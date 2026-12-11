import { accountWriteClient } from './account-write-guard';
import { APIGatewayProxyHandler } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { CORS_HEADERS, ownerIdForEmail, verifyAccountSession } from './auth-utils';

import { initializeUsage, STORAGE_QUOTA } from './storage-quota';

const ddbClient = new DynamoDBClient({});
const baseDb = DynamoDBDocumentClient.from(ddbClient);
const s3Client = new S3Client({});

const FILES_TABLE = process.env.FILES_TABLE || 'QuantumVault-Files';
const BUCKET_NAME = process.env.BUCKET_NAME || '';
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) throw new Error('JWT_SECRET environment variable is required');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** kemCT (1088) + wrappedDEK (40), base64-encoded. */
const WRAPPED_KEY_BASE64_LEN = 1504;
const MAX_FILE_SIZE = 200 * 1024 * 1024 + 16 * 1024 + 1158;

function badRequest(message: string) {
  return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ error: message }) };
}

/**
 * Create a v2 file record and return a pre-signed S3 PUT URL.
 *
 * The client has already encrypted the file. This handler never sees plaintext
 * content, a plaintext filename, a DEK, or the user's private key. It only stores
 * the opaque encrypted metadata, the ML-KEM wrapped DEK, and the S3 object key.
 */
export const handler: APIGatewayProxyHandler = async (event) => {
  const authHeader = event.headers.Authorization || event.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    return {
      statusCode: 401,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'Missing Authorization header' }),
    };
  }

  const user = await verifyAccountSession(authHeader.substring(7), JWT_SECRET);
  if (!user?.email) {
    return {
      statusCode: 401,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'Invalid token' }),
    };
  }
  const docClient = accountWriteClient(baseDb, user.email, user.sessionVersion ?? 0, user.accountId);

  if (!event.body) return badRequest('Request body is required');

  try {
    const body = JSON.parse(event.body);
    const { fileId, fileSize, encryptedMetadata, wrappedKey } = body;

    if (typeof fileId !== 'string' || !UUID_RE.test(fileId)) {
      return badRequest('fileId must be a UUID');
    }
    if (
      typeof fileSize !== 'number' ||
      !Number.isSafeInteger(fileSize) ||
      fileSize < 0 ||
      fileSize > MAX_FILE_SIZE
    ) {
      return badRequest('fileSize must be a non-negative integer');
    }
    if (typeof encryptedMetadata !== 'string' || encryptedMetadata.length === 0 || encryptedMetadata.length > 32768) {
      return badRequest('encryptedMetadata is required');
    }
    if (typeof wrappedKey !== 'string' || wrappedKey.length !== WRAPPED_KEY_BASE64_LEN) {
      return badRequest('wrappedKey must be a base64-encoded ML-KEM envelope');
    }

    const ownerID = ownerIdForEmail(user.email, user.accountId);
    const s3CiphertextKey = `vaults/${ownerID}/${fileId}/ciphertext.enc`;

    const ciphertextUrl = await getSignedUrl(
      s3Client,
      new PutObjectCommand({
        Bucket: BUCKET_NAME,
        Key: s3CiphertextKey,
        ContentType: 'application/octet-stream',
        ContentLength: fileSize,
      }),
      { expiresIn: 900 }
    );

    await initializeUsage(docClient, user.email, ownerID);
    await docClient.send(
      new TransactWriteCommand({ TransactItems: [{ Update: {
        TableName: process.env.USERS_TABLE, Key: { email: user.email },
        UpdateExpression: 'SET storageUsed = storageUsed + :size ADD pendingFileUploads :one',
        ConditionExpression: 'storageUsed <= :remaining',
        ExpressionAttributeValues: { ':one': 1, ':size': fileSize, ':remaining': STORAGE_QUOTA - fileSize },
      } }, { Put: {
        TableName: FILES_TABLE,
        Item: {
          fileId,
          ownerID,
          fileSize,
          encryptedMetadata,
          wrappedKey,
          s3CiphertextKey,
          fileStatus: 'pending',
          uploadReservation: true,
          uploadTimestamp: new Date().toISOString(),
        },
        // A client-generated UUID must never overwrite another record.
        ConditionExpression: 'attribute_not_exists(fileId)',
      } }] })
    );

    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({ fileId, uploadUrl: ciphertextUrl }),
    };
  } catch (error: any) {
    if (error?.name === 'TransactionCanceledException') return { statusCode: 409, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Upload could not start. Storage may be full or the file may already exist.' }) };
    if (error?.name === 'ConditionalCheckFailedException') {
      return {
        statusCode: 409,
        headers: CORS_HEADERS,
        body: JSON.stringify({ error: 'File id already exists' }),
      };
    }
    console.error('Error creating file record:', error);
    return {
      statusCode: 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'Internal server error' }),
    };
  }
};
