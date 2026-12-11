import { accountWriteClient } from './account-write-guard';
import { APIGatewayProxyHandler } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import * as bcrypt from 'bcryptjs';
import { CORS_HEADERS, verifyAccountSession } from './auth-utils';

const baseDb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const reply = (statusCode: number, body: object) => ({ statusCode, headers: CORS_HEADERS, body: JSON.stringify(body) });

/** First-time setup only. Rotation requires a separate protocol and is intentionally unsupported. */
export const handler: APIGatewayProxyHandler = async event => {
  const token = (event.headers?.Authorization || event.headers?.authorization || '').replace(/^Bearer /, '');
  const user = await verifyAccountSession(token, process.env.JWT_SECRET!);
  if (!user?.email) return reply(401, { error: 'Please sign in again.' });
  const db = accountWriteClient(baseDb, user!.email!, user!.sessionVersion ?? 0, user!.accountId);
  try {
    const data = JSON.parse(event.body || '{}');
    if (data.action === 'status') {
      const { Item } = await db.send(new GetCommand({ TableName: process.env.USERS_TABLE, Key: { email: user.email }, ConsistentRead: true, ProjectionExpression: 'recoveryBackup' }));
      return reply(200, { enabled: !!Item?.recoveryBackup });
    }
    const { currentAuthHash, recoveryVerifier, backup } = data;
    if (typeof currentAuthHash !== 'string' || !/^[a-f0-9]{64}$/i.test(currentAuthHash) ||
        typeof recoveryVerifier !== 'string' || !/^[a-f0-9]{64}$/i.test(recoveryVerifier) ||
        !backup || backup.version !== 1 || typeof backup.ciphertext !== 'string' ||
        typeof backup.nonce !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(backup.ciphertext) ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(backup.nonce) ||
        Buffer.from(backup.ciphertext, 'base64').length !== 2416 || Buffer.from(backup.nonce, 'base64').length !== 12) {
      return reply(400, { error: 'Invalid recovery setup.' });
    }
    const account = await db.send(new GetCommand({ TableName: process.env.USERS_TABLE, Key: { email: user.email }, ConsistentRead: true }));
    if (!account.Item || !await bcrypt.compare(currentAuthHash, account.Item.passwordHash)) return reply(401, { error: 'Current password is incorrect.' });
    const verifierHash = await bcrypt.hash(recoveryVerifier, 10);
    await db.send(new UpdateCommand({ TableName: process.env.USERS_TABLE, Key: { email: user.email },
      UpdateExpression: 'SET recoveryBackup = :backup, recoveryVerifierHash = :verifier',
      ConditionExpression: 'attribute_exists(email) AND attribute_not_exists(recoveryBackup) AND passwordHash = :previous',
      ExpressionAttributeValues: { ':backup': backup, ':verifier': verifierHash, ':previous': account.Item.passwordHash },
    }));
    return reply(200, { success: true });
  } catch (error: any) {
    if (error?.name === 'ConditionalCheckFailedException') return reply(409, { error: 'Recovery is already set up or the account changed.' });
    if (error instanceof SyntaxError) return reply(400, { error: 'Invalid request.' });
    console.error('Recovery setup failed', { errorName: typeof error?.name === 'string' ? error.name : 'UnknownError' });
    return reply(500, { error: 'Could not set up recovery.' });
  }
};
