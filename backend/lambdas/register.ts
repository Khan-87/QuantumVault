import { APIGatewayProxyHandler } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { randomUUID } from 'crypto';
import * as bcrypt from 'bcryptjs';
import { CORS_HEADERS, signJwt } from './auth-utils';
import { challengeKey, codeDigest, MAX_ATTEMPTS } from './verification-utils';

const ddbClient = new DynamoDBClient({});
const docClient = DynamoDBDocumentClient.from(ddbClient);
const USERS_TABLE = process.env.USERS_TABLE || 'QuantumVault-Users';
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) throw new Error('JWT_SECRET environment variable is required');

export const handler: APIGatewayProxyHandler = async (event) => {
  if (!event.body) {
    return {
      statusCode: 400,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'Request body is required' }),
    };
  }

  try {
    const {
      email,
      authHash,
      salt,
      kyberPublicKey,
      encryptedPrivateKey,
      privateKeyNonce,
      argon2Params,
      firstName,
      lastName,
      verificationCode, recoveryBackup, recoveryVerifier,
    } = JSON.parse(event.body);

    if (!email || !authHash || !salt) {
      return {
        statusCode: 400,
        headers: CORS_HEADERS,
        body: JSON.stringify({ error: 'Email, authHash, and salt are required' }),
      };
    }

    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return {
        statusCode: 400,
        headers: CORS_HEADERS,
        body: JSON.stringify({ error: 'Invalid email address' }),
      };
    }

    // authHash is 32 bytes hex from HKDF; salt is a random 16-byte hex string.
    if (typeof authHash !== 'string' || !/^[0-9a-f]{64}$/i.test(authHash)) {
      return {
        statusCode: 400,
        headers: CORS_HEADERS,
        body: JSON.stringify({ error: 'authHash must be 64 hex characters' }),
      };
    }
    if (typeof salt !== 'string' || !/^[0-9a-f]{32}$/i.test(salt)) {
      return {
        statusCode: 400,
        headers: CORS_HEADERS,
        body: JSON.stringify({ error: 'salt must be 32 hex characters' }),
      };
    }

    const publicKeyBytes = Buffer.from(kyberPublicKey || '', 'base64');
    const backupBytes = Buffer.from(encryptedPrivateKey || '', 'base64');
    const nonceBytes = Buffer.from(privateKeyNonce || '', 'base64');
    if (publicKeyBytes.length !== 1184) {
      return {
        statusCode: 400,
        headers: CORS_HEADERS,
        body: JSON.stringify({ error: 'kyberPublicKey must be a base64 ML-KEM-768 public key' }),
      };
    }
    if (backupBytes.length < 16 || backupBytes.length > 4096) {
      return {
        statusCode: 400,
        headers: CORS_HEADERS,
        body: JSON.stringify({ error: 'encryptedPrivateKey is missing or invalid' }),
      };
    }
    if (nonceBytes.length !== 12) {
      return {
        statusCode: 400,
        headers: CORS_HEADERS,
        body: JSON.stringify({ error: 'privateKeyNonce must be a base64 12-byte IV' }),
      };
    }
    if (
      argon2Params &&
      (typeof argon2Params.t !== 'number' ||
        typeof argon2Params.m !== 'number' ||
        typeof argon2Params.p !== 'number' ||
        typeof argon2Params.dkLen !== 'number' ||
        argon2Params.t < 1 ||
        argon2Params.t > 10 ||
        argon2Params.m < 8192 ||
        argon2Params.m > 262144 ||
        argon2Params.p < 1 ||
        argon2Params.p > 8 ||
        argon2Params.dkLen !== 32)
    ) {
      return {
        statusCode: 400,
        headers: CORS_HEADERS,
        body: JSON.stringify({ error: 'Invalid Argon2id parameters' }),
      };
    }

    // Optional for compatibility with the deployed older signup client.
    if (recoveryBackup !== undefined || recoveryVerifier !== undefined) {
      if (!recoveryBackup || recoveryBackup.version !== 1 ||
          typeof recoveryBackup.ciphertext !== 'string' || Buffer.from(recoveryBackup.ciphertext, 'base64').length !== 2416 ||
          typeof recoveryBackup.nonce !== 'string' || Buffer.from(recoveryBackup.nonce, 'base64').length !== 12 ||
          typeof recoveryVerifier !== 'string' || !/^[a-f0-9]{64}$/i.test(recoveryVerifier)) {
        return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Invalid recovery backup.' }) };
      }
    }
    const recoveryFields = recoveryBackup ? { recoveryBackup, recoveryVerifierHash: await bcrypt.hash(recoveryVerifier, 10) } : {};
    const normalizedEmail = email.trim().toLowerCase();
    if (typeof verificationCode !== 'string' || !/^\d{8}$/.test(verificationCode)) {
      return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Enter the 8-digit verification code.' }) };
    }
    const now = Math.floor(Date.now() / 1000);
    let challenge;
    try {
      challenge = await docClient.send(new UpdateCommand({TableName: process.env.VERIFICATION_TABLE, Key: {id: challengeKey(normalizedEmail)},
        UpdateExpression: 'ADD attempts :one',
        ConditionExpression: 'attribute_exists(codeHash) AND expiresAt > :now AND attempts < :limit',
        ExpressionAttributeValues: {':one': 1, ':now': now, ':limit': MAX_ATTEMPTS}, ReturnValues: 'ALL_NEW'}));
    } catch (error: any) {
      if (error?.name === 'ConditionalCheckFailedException') return {statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({error: 'Code expired or too many attempts. Request a new code.'})};
      throw error;
    }
    const expectedHash = codeDigest(normalizedEmail, verificationCode, JWT_SECRET!);
    if (challenge.Attributes?.codeHash !== expectedHash) return {statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({error: 'Incorrect code. Please try again.'})};

    // Check if user already exists
    const existingUser = await docClient.send(
      new GetCommand({ TableName: USERS_TABLE, Key: { email: normalizedEmail } })
    );

    if (existingUser.Item) {
      return {
        statusCode: 400,
        headers: CORS_HEADERS,
        body: JSON.stringify({ error: 'User already exists' }),
      };
    }

    // Hash the authHash with bcrypt (double-hash defense)
    const accountId = randomUUID();
    const saltRounds = 10;
    const authHashHashed = await bcrypt.hash(authHash, saltRounds);

    // Save to DynamoDB
    await docClient.send(
      new TransactWriteCommand({ TransactItems: [
        { Delete: {TableName: process.env.VERIFICATION_TABLE, Key: {id: challengeKey(normalizedEmail)},
          ConditionExpression: 'codeHash = :hash AND expiresAt > :now AND attempts <= :limit',
          ExpressionAttributeValues: {':hash': expectedHash, ':now': Math.floor(Date.now() / 1000), ':limit': MAX_ATTEMPTS}} },
        { Put: { TableName: USERS_TABLE, ConditionExpression: 'attribute_not_exists(email)', Item: {
          email: normalizedEmail, accountId,
          pbkdf2Salt: salt,
          passwordHash: authHashHashed,
          kyberPublicKey: kyberPublicKey || '',
          encryptedPrivateKey: encryptedPrivateKey || '',
          privateKeyNonce: privateKeyNonce || '',
          argon2Params: argon2Params || null,
          firstName: firstName || '',
          lastName: lastName || '',
          storageUsed: 0, sessionVersion: 0, ...recoveryFields,
          createdAt: new Date().toISOString(),
          emailVerified: true,
        } } },
      ] })
    );

    const token = signJwt({ email: normalizedEmail, accountId, sessionVersion: 0 }, JWT_SECRET);

    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({ token, email: normalizedEmail }),
    };
  } catch (error: any) {
    if (error?.name === 'ConditionalCheckFailedException' || error?.name === 'TransactionCanceledException') return { statusCode: 409, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Account or verification code changed. Please try again.' }) };
    console.error('Error during registration:', error);
    return {
      statusCode: 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'Internal server error' }),
    };
  }
};
