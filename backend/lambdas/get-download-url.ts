import { APIGatewayProxyHandler } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { CORS_HEADERS, ownerIdForEmail, verifyJwt } from './auth-utils';

const ddbClient = new DynamoDBClient({});
const docClient = DynamoDBDocumentClient.from(ddbClient);
const s3Client = new S3Client({});

const FILES_TABLE = process.env.FILES_TABLE || 'QuantumVault-Files';
const BUCKET_NAME = process.env.BUCKET_NAME || '';
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) throw new Error('JWT_SECRET environment variable is required');

/**
 * Return a short-lived pre-signed GET URL for the encrypted blob.
 *
 * Accepts `GET /files/{fileId}/download` and the older
 * `POST /files/download-url` with `{ fileId }`. The response includes the
 * encrypted metadata and wrapped DEK so the browser can decrypt locally; the
 * server never returns plaintext or a plaintext filename.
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

  const user = verifyJwt(authHeader.substring(7), JWT_SECRET);
  if (!user?.email) {
    return {
      statusCode: 401,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'Invalid token' }),
    };
  }

  let fileId = event.pathParameters?.fileId ?? event.queryStringParameters?.fileId;
  if (!fileId && event.body) {
    try {
      fileId = JSON.parse(event.body).fileId;
    } catch {
      return {
        statusCode: 400,
        headers: CORS_HEADERS,
        body: JSON.stringify({ error: 'Invalid JSON body' }),
      };
    }
  }

  if (!fileId) {
    return {
      statusCode: 400,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'fileId is required' }),
    };
  }

  try {
    const result = await docClient.send(
      new GetCommand({ TableName: FILES_TABLE, Key: { fileId } })
    );

    const file = result.Item;
    if (!file) {
      return {
        statusCode: 404,
        headers: CORS_HEADERS,
        body: JSON.stringify({ error: 'File not found' }),
      };
    }

    let wrappedKey = file.wrappedKey;
    let ownerEmail: string | undefined;
    if (file.ownerID !== ownerIdForEmail(user.email)) {
      const share = await docClient.send(new GetCommand({ TableName: process.env.SHARES_TABLE, Key: { fileId, recipient: user.email.trim().toLowerCase() }, ConsistentRead: true }));
      if (file.fileStatus !== 'uploaded' || !share.Item || share.Item.permission !== 'view' || (share.Item.expiresAt && share.Item.expiresAt <= Date.now()) || file.ownerID !== ownerIdForEmail(share.Item.ownerEmail || '')) {
        return { statusCode: 403, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Access denied' }) };
      }
      wrappedKey = share.Item.wrappedKey;
      ownerEmail = share.Item.ownerEmail;
    }

    if (!file.s3CiphertextKey) {
      return {
        statusCode: 409,
        headers: CORS_HEADERS,
        body: JSON.stringify({ error: 'File has no ciphertext object' }),
      };
    }

    const downloadUrl = await getSignedUrl(
      s3Client,
      new GetObjectCommand({ Bucket: BUCKET_NAME, Key: file.s3CiphertextKey }),
      { expiresIn: ownerEmail ? 60 : 900 }
    );

    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({
        fileId,
        downloadUrl,
        fileSize: file.fileSize,
        encryptedMetadata: file.encryptedMetadata,
        wrappedKey,
        ownerEmail,
      }),
    };
  } catch (error: any) {
    console.error('Error generating download URL:', error);
    return {
      statusCode: 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'Internal server error' }),
    };
  }
};
