import { APIGatewayProxyHandler } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { createHash } from 'crypto';
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { CORS_HEADERS, ownerIdForEmail, verifyAccountSession } from './auth-utils';
import { permissionAllows } from './share-permissions';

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

  const user = await verifyAccountSession(authHeader.substring(7), JWT_SECRET);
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
      new GetCommand({ TableName: FILES_TABLE, Key: { fileId }, ConsistentRead: true })
    );

    const file = result.Item;
    if (!file) {
      return {
        statusCode: 404,
        headers: CORS_HEADERS,
        body: JSON.stringify({ error: 'File not found' }),
      };
    }

    // A deletion reservation is the logical removal point. Do not issue new
    // URLs while storage cleanup is pending, including to the owner.
    if ((file.fileStatus === 'deleting' || file.fileStatus === 'deleted')) {
      return { statusCode: 404, headers: CORS_HEADERS, body: JSON.stringify({ error: 'File not found' }) };
    }

    let wrappedKey = file.wrappedKey;
    let ownerEmail: string | undefined;
    if (file.ownerID !== ownerIdForEmail(user.email, user.accountId)) {
      const share = await docClient.send(new GetCommand({ TableName: process.env.SHARES_TABLE, Key: { fileId, recipient: user.email.trim().toLowerCase() }, ConsistentRead: true }));
      const direct = share.Item && typeof share.Item.permission === 'string' && permissionAllows(share.Item, 'preview')  ? share.Item : undefined;
      if (file.fileStatus !== 'uploaded') return { statusCode: 403, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Access denied' }) };
      if (direct) {
        wrappedKey = direct.wrappedKey; ownerEmail = direct.ownerEmail;
      } else {
        const folderId = event.queryStringParameters?.folderId || '';
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(folderId)) return { statusCode: 403, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Access denied' }) };
        const recipient = user.email.trim().toLowerCase(), shareId = `${file.ownerID}:${folderId}`, grantId = `${shareId}:${recipient}`;
        const folderShare = await docClient.send(new GetCommand({ TableName: process.env.FOLDER_SHARES_TABLE, Key: {shareId, recipient}, ConsistentRead: true }));
        const grant = await docClient.send(new GetCommand({ TableName: process.env.FOLDER_FILE_KEYS_TABLE, Key: {fileId, grantId}, ConsistentRead: true }));
        const folder = folderShare.Item;
        if (!folder || !grant.Item || !permissionAllows(folder, 'preview') || typeof folder.wrappedKey !== 'string' || grant.Item.shareKeyDigest !== createHash('sha256').update(folder.wrappedKey).digest('hex')) return { statusCode: 403, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Access denied' }) };
        const owner = await docClient.send(new GetCommand({ TableName: process.env.USERS_TABLE, Key: { email: folder.ownerEmail }, ConsistentRead: true, ProjectionExpression: 'vaultRevision, deletionState, accountId' }));
        if (!owner.Item || owner.Item.deletionState || file.ownerID !== ownerIdForEmail(folder.ownerEmail, owner.Item.accountId) || !Number.isSafeInteger(folder.vaultRevision) || (owner.Item.vaultRevision || 0) !== folder.vaultRevision) return { statusCode: 403, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Access denied' }) };
        wrappedKey = grant.Item.wrappedKey; ownerEmail = folder.ownerEmail;
      }
    }

    if (ownerEmail) {
      const {Item: ownerAccount} = await docClient.send(new GetCommand({TableName: process.env.USERS_TABLE, Key: {email: ownerEmail}, ConsistentRead: true, ProjectionExpression: 'deletionState, accountId'}));
      if (!ownerAccount || ownerAccount.deletionState || file.ownerID !== ownerIdForEmail(ownerEmail, ownerAccount.accountId)) return {statusCode: 403, headers: CORS_HEADERS, body: JSON.stringify({error: 'Access denied'})};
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
      new GetObjectCommand({ Bucket: BUCKET_NAME, Key: file.s3CiphertextKey, ...(file.s3VersionId ? {VersionId: file.s3VersionId} : {}) }),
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
