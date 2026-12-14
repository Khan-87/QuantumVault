import { accountWriteClient } from './account-write-guard';
import { APIGatewayProxyHandler } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import * as bcrypt from 'bcryptjs';
import { CORS_HEADERS, signJwt, verifyAccountSession } from './auth-utils';
import { MAX_ATTEMPTS, passwordChangeDigest, passwordChangeKey } from './verification-utils';
const baseDb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const reply = (statusCode: number, body: object) => ({ statusCode, headers: CORS_HEADERS, body: JSON.stringify(body) });
export const handler: APIGatewayProxyHandler = async event => {
  const token = (event.headers?.Authorization || event.headers?.authorization || '').replace(/^Bearer /, '');
  const user = await verifyAccountSession(token, process.env.JWT_SECRET!);
  if (!user?.email) return reply(401, { error: 'Invalid token' });
  const db = accountWriteClient(baseDb, user!.email!, user!.sessionVersion ?? 0, user!.accountId);
  let stage = 'validate';
  try {
    const { currentAuthHash, authHash, salt, encryptedPrivateKey, privateKeyNonce, verificationCode, argon2Params: p, signOutOtherSessions } = JSON.parse(event.body || '{}');
    // Older clients omit this flag and keep the previous behaviour: other sessions stay valid until they expire.
    const revokeOthers = signOutOtherSessions === true;
    if (![currentAuthHash, authHash].every(v => typeof v === 'string' && /^[a-f0-9]{64}$/i.test(v)) ||
      typeof salt !== 'string' || !/^[a-f0-9]{32}$/i.test(salt) ||
      typeof encryptedPrivateKey !== 'string' || Buffer.from(encryptedPrivateKey, 'base64').length !== 2416 ||
      typeof privateKeyNonce !== 'string' || Buffer.from(privateKeyNonce, 'base64').length !== 12 ||
      !p || ![p.t, p.m, p.p, p.dkLen].every(Number.isSafeInteger) || p.t < 1 || p.t > 10 || p.m < 8192 || p.m > 262144 || p.p < 1 || p.p > 8 || p.dkLen !== 32) {
      return reply(400, { error: 'Invalid password backup parameters' });
    }
    stage = 'read-account';
    const { Item: account } = await db.send(new GetCommand({ TableName: process.env.USERS_TABLE, Key: { email: user.email }, ConsistentRead: true }));
    if (!account || !await bcrypt.compare(currentAuthHash, account.passwordHash)) return reply(401, { error: 'Current password is incorrect' });
    if (typeof verificationCode !== 'string' || !/^\d{8}$/.test(verificationCode)) return reply(400, {error: 'Enter the 8-digit verification code.'});
    const now = Math.floor(Date.now() / 1000);
    let challenge;
    try {
      stage = 'verify-code';
      challenge = await baseDb.send(new UpdateCommand({TableName: process.env.VERIFICATION_TABLE, Key: {id: passwordChangeKey(user.email)}, UpdateExpression: 'ADD attempts :one', ConditionExpression: 'attribute_exists(codeHash) AND expiresAt > :now AND attempts < :limit', ExpressionAttributeValues: {':one': 1, ':now': now, ':limit': MAX_ATTEMPTS}, ReturnValues: 'ALL_NEW'}));
    } catch (error: any) {
      if (error?.name === 'ConditionalCheckFailedException') return reply(400, {error: 'Code expired or too many attempts. Request a new code.'});
      throw error;
    }
    const digest = passwordChangeDigest(user.email, verificationCode, process.env.JWT_SECRET!, token);
    if (challenge.Attributes?.codeHash !== digest) return reply(400, {error: 'Incorrect code. Please try again.'});
    stage = 'update-account';
    const passwordHash = await bcrypt.hash(authHash, 10);
    await db.send(new TransactWriteCommand({TransactItems: [{Delete: {TableName: process.env.VERIFICATION_TABLE, Key: {id: passwordChangeKey(user.email)}, ConditionExpression: 'codeHash = :hash AND expiresAt > :now AND attempts <= :limit', ExpressionAttributeValues: {':hash': digest, ':now': Math.floor(Date.now() / 1000), ':limit': MAX_ATTEMPTS}}}, {Update: {
      TableName: process.env.USERS_TABLE, Key: { email: user.email },
      // Advancing sessionVersion invalidates every token issued before this change.
      UpdateExpression: 'SET passwordHash = :hash, pbkdf2Salt = :salt, encryptedPrivateKey = :backup, privateKeyNonce = :nonce, argon2Params = :params' + (revokeOthers ? ' ADD sessionVersion :sessionStep' : ''),
      ConditionExpression: 'passwordHash = :previous',
      ExpressionAttributeValues: { ':hash': passwordHash, ':salt': salt, ':backup': encryptedPrivateKey, ':nonce': privateKeyNonce, ':params': p, ':previous': account.passwordHash, ...(revokeOthers ? { ':sessionStep': 1 } : {}) },
    }}]}));
    if (!revokeOthers) return reply(200, { success: true, otherSessionsSignedOut: false });
    // The account guard required sessionVersion to equal the caller's version, so the new value is exactly one higher.
    // Issue a replacement token so the device that made the change stays signed in.
    const sessionVersion = (user.sessionVersion ?? 0) + 1;
    const newToken = signJwt({ email: user.email, ...(user.accountId ? { accountId: user.accountId } : {}), sessionVersion }, process.env.JWT_SECRET!);
    return reply(200, { success: true, otherSessionsSignedOut: true, token: newToken });
  } catch (error: any) {
    if (error?.name === 'ConditionalCheckFailedException' || error?.name === 'TransactionCanceledException') return reply(409, { error: 'Account changed. Sign in again before retrying.' });
    if (error instanceof SyntaxError) return reply(400, { error: 'Invalid request' });
    console.error('Password change failed', { stage, errorName: typeof error?.name === 'string' ? error.name : 'UnknownError' });
    return reply(500, { error: 'Password change failed' });
  }
};
