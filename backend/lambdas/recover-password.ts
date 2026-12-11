import { APIGatewayProxyHandler } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import * as bcrypt from 'bcryptjs';
import { CORS_HEADERS } from './auth-utils';
import { MAX_ATTEMPTS, normalizeEmail, validEmail, passwordRecoveryKey, passwordRecoveryDigest } from './verification-utils';

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const reply = (statusCode: number, body: object) => ({ statusCode, headers: CORS_HEADERS, body: JSON.stringify(body) });
const denied = () => reply(400, { error: 'Recovery details are invalid or expired. Request a new code and try again.' });

/** Email code and a verifier derived from the user's recovery key are both required. */
export const handler: APIGatewayProxyHandler = async event => {
  try {
    const data = JSON.parse(event.body || '{}');
    const email = normalizeEmail(data.email);
    if (!validEmail(email) || !['unlock', 'reset'].includes(data.action) ||
      typeof data.code !== 'string' || !/^\d{8}$/.test(data.code) ||
      typeof data.recoveryVerifier !== 'string' || !/^[a-f0-9]{64}$/i.test(data.recoveryVerifier)) return denied();
    const now = Math.floor(Date.now() / 1000);
    let challenge;
    try {
      challenge = await db.send(new UpdateCommand({ TableName: process.env.VERIFICATION_TABLE, Key: { id: passwordRecoveryKey(email) },
        UpdateExpression: 'ADD attempts :one', ConditionExpression: 'attribute_exists(codeHash) AND expiresAt > :now AND attempts < :limit',
        ExpressionAttributeValues: { ':one': 1, ':now': now, ':limit': MAX_ATTEMPTS }, ReturnValues: 'ALL_NEW' }));
    } catch (error: any) { if (error?.name === 'ConditionalCheckFailedException') return denied(); throw error; }
    const digest = passwordRecoveryDigest(email, data.code, process.env.JWT_SECRET!);
    if (challenge.Attributes?.codeHash !== digest) return denied();
    const { Item: account } = await db.send(new GetCommand({ TableName: process.env.USERS_TABLE, Key: { email }, ConsistentRead: true }));
    if (account?.deletionState || !account?.recoveryBackup || !account.recoveryVerifierHash || !await bcrypt.compare(data.recoveryVerifier, account.recoveryVerifierHash)) return denied();
    if (data.action === 'unlock') return reply(200, { backup: account.recoveryBackup, kyberPublicKey: account.kyberPublicKey });
    const { authHash, salt, encryptedPrivateKey, privateKeyNonce, argon2Params: p } = data;
    if (typeof authHash !== 'string' || !/^[a-f0-9]{64}$/i.test(authHash) || typeof salt !== 'string' || !/^[a-f0-9]{32}$/i.test(salt) ||
      typeof encryptedPrivateKey !== 'string' || Buffer.from(encryptedPrivateKey, 'base64').length !== 2416 ||
      typeof privateKeyNonce !== 'string' || Buffer.from(privateKeyNonce, 'base64').length !== 12 ||
      !p || ![p.t, p.m, p.p, p.dkLen].every(Number.isSafeInteger) || p.t < 1 || p.t > 10 || p.m < 8192 || p.m > 262144 || p.p < 1 || p.p > 8 || p.dkLen !== 32) return reply(400, { error: 'Invalid password backup parameters.' });
    const newHash = await bcrypt.hash(authHash, 10);
    await db.send(new TransactWriteCommand({ TransactItems: [
      { Delete: { TableName: process.env.VERIFICATION_TABLE, Key: { id: passwordRecoveryKey(email) }, ConditionExpression: 'codeHash = :hash AND expiresAt > :now AND attempts <= :limit', ExpressionAttributeValues: { ':hash': digest, ':now': Math.floor(Date.now() / 1000), ':limit': MAX_ATTEMPTS } } },
      { Update: { TableName: process.env.USERS_TABLE, Key: { email }, UpdateExpression: 'SET passwordHash = :hash, pbkdf2Salt = :salt, encryptedPrivateKey = :backup, privateKeyNonce = :nonce, argon2Params = :params ADD sessionVersion :one', ConditionExpression: 'attribute_not_exists(deletionState) AND passwordHash = :previous AND recoveryVerifierHash = :verifier', ExpressionAttributeValues: { ':one': 1, ':hash': newHash, ':salt': salt, ':backup': encryptedPrivateKey, ':nonce': privateKeyNonce, ':params': p, ':previous': account.passwordHash, ':verifier': account.recoveryVerifierHash } } },
    ] }));
    return reply(200, { success: true });
  } catch (error: any) {
    if (error?.name === 'TransactionCanceledException' || error?.name === 'ConditionalCheckFailedException') return denied();
    if (error instanceof SyntaxError) return reply(400, { error: 'Invalid request.' });
    console.error('Password recovery failed', { errorName: typeof error?.name === 'string' ? error.name : 'UnknownError' });
    return reply(500, { error: 'Could not recover account.' });
  }
};
