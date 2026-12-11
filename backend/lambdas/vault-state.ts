import { accountWriteClient } from './account-write-guard';
import { APIGatewayProxyHandler } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { CORS_HEADERS, verifyAccountSession } from './auth-utils';
const baseDb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const reply = (statusCode: number, body: object) => ({ statusCode, headers: CORS_HEADERS, body: JSON.stringify(body) });
export const handler: APIGatewayProxyHandler = async event => {
  const user = await verifyAccountSession((event.headers.Authorization || event.headers.authorization || '').replace(/^Bearer /, ''), process.env.JWT_SECRET!);
  if (!user?.email) return reply(401, { error: 'Invalid token' });
  const db = accountWriteClient(baseDb, user!.email!, user!.sessionVersion ?? 0, user!.accountId);
  const key = { email: user.email };
  try {
    if (event.httpMethod === 'GET') {
      const { Item } = await db.send(new GetCommand({ TableName: process.env.USERS_TABLE, Key: key, ConsistentRead: true, ProjectionExpression: 'vaultState, vaultRevision' }));
      return reply(200, { encryptedState: Item?.vaultState || null, revision: Item?.vaultRevision || 0, legacyMigrationAllowed: !user.accountId });
    }
    const { encryptedState, revision } = JSON.parse(event.body || '{}');
    if (typeof encryptedState !== 'string' || encryptedState.length < 40 || encryptedState.length > 200000 || !Number.isSafeInteger(revision) || revision < 0) return reply(400, { error: 'Invalid vault state' });
    await db.send(new UpdateCommand({ TableName: process.env.USERS_TABLE, Key: key,
      UpdateExpression: 'SET vaultState = :state, vaultRevision = :next',
      ConditionExpression: 'attribute_exists(email) AND (vaultRevision = :revision OR (attribute_not_exists(vaultRevision) AND :revision = :zero))',
      ExpressionAttributeValues: { ':state': encryptedState, ':next': revision + 1, ':revision': revision, ':zero': 0 },
    }));
    return reply(200, { revision: revision + 1 });
  } catch (error: any) {
    if (error?.name === 'ConditionalCheckFailedException') {
      return reply(409, { error: 'Vault organization changed on another device. Sign in again to reload before making further changes.' });
    }
    return reply(error instanceof SyntaxError ? 400 : 500, { error: 'Could not save vault organization' });
  }
};
