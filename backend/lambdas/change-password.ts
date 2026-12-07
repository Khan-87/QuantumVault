import { APIGatewayProxyHandler } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import * as bcrypt from 'bcryptjs';
import { CORS_HEADERS, verifyJwt } from './auth-utils';
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const reply = (statusCode: number, body: object) => ({ statusCode, headers: CORS_HEADERS, body: JSON.stringify(body) });
export const handler: APIGatewayProxyHandler = async event => {
  const user = verifyJwt((event.headers.Authorization || event.headers.authorization || '').replace(/^Bearer /, ''), process.env.JWT_SECRET!);
  if (!user?.email) return reply(401, { error: 'Invalid token' });
  try {
    const { currentAuthHash, authHash, salt, encryptedPrivateKey, privateKeyNonce, argon2Params: p } = JSON.parse(event.body || '{}');
    if (![currentAuthHash, authHash].every(v => typeof v === 'string' && /^[a-f0-9]{64}$/i.test(v)) ||
      typeof salt !== 'string' || !/^[a-f0-9]{32}$/i.test(salt) ||
      typeof encryptedPrivateKey !== 'string' || Buffer.from(encryptedPrivateKey, 'base64').length !== 2416 ||
      typeof privateKeyNonce !== 'string' || Buffer.from(privateKeyNonce, 'base64').length !== 12 ||
      !p || ![p.t, p.m, p.p, p.dkLen].every(Number.isSafeInteger) || p.t < 1 || p.t > 10 || p.m < 8192 || p.m > 262144 || p.p < 1 || p.p > 8 || p.dkLen !== 32) {
      return reply(400, { error: 'Invalid password backup parameters' });
    }
    const { Item: account } = await db.send(new GetCommand({ TableName: process.env.USERS_TABLE, Key: { email: user.email }, ConsistentRead: true }));
    if (!account || !await bcrypt.compare(currentAuthHash, account.passwordHash)) return reply(401, { error: 'Current password is incorrect' });
    const passwordHash = await bcrypt.hash(authHash, 10);
    await db.send(new UpdateCommand({
      TableName: process.env.USERS_TABLE, Key: { email: user.email },
      UpdateExpression: 'SET passwordHash = :hash, pbkdf2Salt = :salt, encryptedPrivateKey = :backup, privateKeyNonce = :nonce, argon2Params = :params',
      ConditionExpression: 'passwordHash = :previous',
      ExpressionAttributeValues: { ':hash': passwordHash, ':salt': salt, ':backup': encryptedPrivateKey, ':nonce': privateKeyNonce, ':params': p, ':previous': account.passwordHash },
    }));
    return reply(200, { success: true });
  } catch (error: any) {
    if (error?.name === 'ConditionalCheckFailedException') return reply(409, { error: 'Account changed. Sign in again before retrying.' });
    if (error instanceof SyntaxError) return reply(400, { error: 'Invalid request' });
    return reply(500, { error: 'Password change failed' });
  }
};
