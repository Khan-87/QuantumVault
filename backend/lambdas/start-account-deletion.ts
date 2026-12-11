import { APIGatewayProxyHandler } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, TransactWriteCommand, GetCommand } from '@aws-sdk/lib-dynamodb';
import { createHmac } from 'crypto';
import { CORS_HEADERS, ownerIdForEmail, verifyAccountSession, verifyJwt } from './auth-utils';
import { accountDeletionKey } from './verification-utils';

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const reply = (statusCode: number, body: object) => ({ statusCode, headers: CORS_HEADERS, body: JSON.stringify(body) });

/** Accept final confirmation; cleanup continues through a durable scheduled job. */
export const handler: APIGatewayProxyHandler = async event => {
  const token = (event.headers?.authorization || event.headers?.Authorization || '').replace(/^Bearer /, '');
  const session = verifyJwt(token, process.env.JWT_SECRET!);
  if (!session?.email) return reply(401, { error: 'Please sign in again.' });
  try {
    const { confirm } = JSON.parse(event.body || '{}');
    if (confirm !== true) return reply(400, { error: 'Confirm account deletion to continue.' });
    const {Item: account} = await db.send(new GetCommand({TableName: process.env.USERS_TABLE, Key: {email: session.email}, ConsistentRead: true}));
    const sessionDigest = createHmac('sha256', process.env.JWT_SECRET!).update('qv-deletion-session-v1\0').update(token).digest('hex');
    if (account?.deletionState && account.deletionJobId === sessionDigest) return reply(202, {status: 'pending'});
    if (!await verifyAccountSession(token, process.env.JWT_SECRET!)) return reply(401, {error: 'Please sign in again.'});
    if (!account?.passwordHash) return reply(401, {error: 'Please sign in again.'});
    const passwordDigest = createHmac('sha256', process.env.JWT_SECRET!).update(account.passwordHash).digest('hex');
    const version = session.sessionVersion ?? 0;
    const now = Math.floor(Date.now() / 1000);
    const jobId = sessionDigest;
    await db.send(new TransactWriteCommand({ TransactItems: [
      { Delete: { TableName: process.env.VERIFICATION_TABLE, Key: { id: accountDeletionKey(session.email) },
        ConditionExpression: 'attribute_exists(verifiedAt) AND verifiedSession = :session AND deletionPassword = :password AND expiresAt > :now',
        ExpressionAttributeValues: { ':session': sessionDigest, ':password': passwordDigest, ':now': now } } },
      { Update: { TableName: process.env.USERS_TABLE, Key: { email: session.email },
        UpdateExpression: 'SET deletionState = :state, deletionJobId = :job, deletionRequestedAt = :now, sessionVersion = :next',
        ConditionExpression: (session.accountId ? 'accountId = :accountId' : 'attribute_not_exists(accountId)') + ' AND attribute_exists(email) AND passwordHash = :passwordHash AND attribute_not_exists(deletionState) AND (sessionVersion = :version OR (attribute_not_exists(sessionVersion) AND :version = :zero))',
        ExpressionAttributeValues: { ...(session.accountId ? {':accountId': session.accountId} : {}), ':passwordHash': account.passwordHash, ':state': 'pending', ':job': jobId, ':now': now, ':next': version + 1, ':version': version, ':zero': 0 } } },
      { Put: { TableName: process.env.ACCOUNT_DELETION_JOBS_TABLE, Item: { jobId, email: session.email, status: 'pending', createdAt: now, notBefore: now + 1800, ownerID: ownerIdForEmail(session.email, session.accountId) }, ConditionExpression: 'attribute_not_exists(jobId)' } },
    ] }));
    return reply(202, { status: 'pending' });
  } catch (error: any) {
    if (error?.name === 'TransactionCanceledException' || error?.name === 'ConditionalCheckFailedException') return reply(409, { error: 'Verification expired or account changed. Start again.' });
    if (error instanceof SyntaxError) return reply(400, { error: 'Invalid request.' });
    console.error('Could not start account deletion', { errorName: typeof error?.name === 'string' ? error.name : 'UnknownError' });
    return reply(500, { error: 'Could not start account deletion.' });
  }
};
