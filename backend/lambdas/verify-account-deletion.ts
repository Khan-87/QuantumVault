import { APIGatewayProxyHandler } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, UpdateCommand, DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { createHmac, timingSafeEqual } from 'crypto';
import { CORS_HEADERS, verifyAccountSession } from './auth-utils';
import { accountDeletionDigest, accountDeletionKey, MAX_ATTEMPTS } from './verification-utils';

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const reply = (statusCode: number, body: object) => ({ statusCode, headers: CORS_HEADERS, body: JSON.stringify(body) });
const invalid = () => reply(400, { error: 'The code is incorrect or expired. Request a new code.' });

/** Verifies the code but does not delete or schedule deletion. */
export const handler: APIGatewayProxyHandler = async event => {
  const token = (event.headers?.authorization || event.headers?.Authorization || '').replace(/^Bearer /, '');
  const session = await verifyAccountSession(token, process.env.JWT_SECRET!);
  if (!session?.email) return reply(401, { error: 'Please sign in again.' });
  try {
    const { code, action } = JSON.parse(event.body || '{}');
    if (action === 'cancel') {
      await db.send(new DeleteCommand({TableName: process.env.VERIFICATION_TABLE, Key: {id: accountDeletionKey(session.email)}}));
      return reply(200, {canceled: true});
    }
    if (typeof code !== 'string' || !/^\d{8}$/.test(code)) return invalid();
    const now = Math.floor(Date.now() / 1000);
    let challenge;
    try {
      challenge = await db.send(new UpdateCommand({ TableName: process.env.VERIFICATION_TABLE,
        Key: { id: accountDeletionKey(session.email) }, UpdateExpression: 'ADD attempts :one',
        ConditionExpression: 'attribute_exists(codeHash) AND expiresAt > :now AND attempts < :limit AND attribute_not_exists(verifiedAt)',
        ExpressionAttributeValues: { ':one': 1, ':now': now, ':limit': MAX_ATTEMPTS }, ReturnValues: 'ALL_NEW' }));
    } catch (error: any) { if (error?.name === 'ConditionalCheckFailedException') return invalid(); throw error; }
    const digest = accountDeletionDigest(session.email, code, process.env.JWT_SECRET!, token);
    const actual = challenge.Attributes?.codeHash;
    if (typeof actual !== 'string' || !/^[a-f0-9]{64}$/.test(actual) || !timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(digest, 'hex'))) return invalid();
    await db.send(new UpdateCommand({ TableName: process.env.VERIFICATION_TABLE, Key: { id: accountDeletionKey(session.email) },
      UpdateExpression: 'SET verifiedAt = :now, verifiedSession = :session',
      ConditionExpression: 'codeHash = :hash AND expiresAt > :now AND attempts <= :limit AND attribute_not_exists(verifiedAt)',
      ExpressionAttributeValues: { ':hash': digest, ':session': createHmac('sha256', process.env.JWT_SECRET!).update('qv-deletion-session-v1\0').update(token).digest('hex'), ':now': Math.floor(Date.now() / 1000), ':limit': MAX_ATTEMPTS } }));
    return reply(200, { verified: true });
  } catch (error: any) {
    if (error?.name === 'ConditionalCheckFailedException') return invalid();
    if (error instanceof SyntaxError) return reply(400, { error: 'Invalid request.' });
    console.error('Deletion verification failed', { errorName: typeof error?.name === 'string' ? error.name : 'UnknownError' });
    return reply(500, { error: 'Could not verify the code.' });
  }
};
