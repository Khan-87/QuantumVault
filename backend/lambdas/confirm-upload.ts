import { accountWriteClient } from './account-write-guard';
import { createHash } from 'crypto';
import { APIGatewayProxyHandler } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { CORS_HEADERS, ownerIdForEmail, verifyAccountSession } from './auth-utils';

const ddbClient = new DynamoDBClient({});
const baseDb = DynamoDBDocumentClient.from(ddbClient);
const s3Client = new S3Client({});

const FILES_TABLE = process.env.FILES_TABLE || 'QuantumVault-Files';
const BUCKET_NAME = process.env.BUCKET_NAME || '';
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) throw new Error('JWT_SECRET environment variable is required');

/**
 * Mark a pending upload as uploaded.
 *
 * Accepts both `POST /files/{fileId}/confirm` and the older
 * `POST /files/confirm` with `{ fileId }` in the body. The record must belong
 * to the authenticated user, and the encrypted object must exist in S3 before
 * the file becomes visible as a completed upload.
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

  let body: any;
  try { body = JSON.parse(event.body || '{}'); } catch { return {statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({error: 'Invalid JSON body'})}; }
  const vault = body.vault;
  if (vault !== undefined && (typeof vault?.encryptedState !== 'string' || vault.encryptedState.length < 40 || vault.encryptedState.length > 200000 || !Number.isSafeInteger(vault.revision) || vault.revision < 0)) return {statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({error: 'Invalid vault state'})};
  const digest = vault ? createHash('sha256').update(JSON.stringify([vault.revision, vault.encryptedState])).digest('hex') : undefined;
  let fileId = event.pathParameters?.fileId;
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

    if (file.ownerID !== ownerIdForEmail(user.email, user.accountId)) {
      return {
        statusCode: 403,
        headers: CORS_HEADERS,
        body: JSON.stringify({ error: 'Access denied' }),
      };
    }

    if (vault && file.fileStatus === 'uploaded' && file.confirmationDigest === digest) return {statusCode: 200, headers: CORS_HEADERS, body: JSON.stringify({success: true, fileId, revision: file.confirmationRevision})};
    if (vault && file.fileStatus === 'uploaded') return {statusCode: 409, headers: CORS_HEADERS, body: JSON.stringify({error: 'Upload already confirmed with different organization. Reload your vault.'})};
    if (!vault && file.fileStatus === 'uploaded') return {statusCode: 200, headers: CORS_HEADERS, body: JSON.stringify({success: true, fileId})};
    let objectVersion: string | undefined;
    try {
      const head = await s3Client.send(
        new HeadObjectCommand({ Bucket: BUCKET_NAME, Key: file.s3CiphertextKey })
      );
      objectVersion = head.VersionId;
      if (file.uploadReservation && (!objectVersion || objectVersion === 'null')) {
        return {statusCode: 503, headers: CORS_HEADERS, body: JSON.stringify({error: 'Storage versioning is unavailable. Please retry later.'})};
      }
      if (typeof head.ContentLength === 'number' && head.ContentLength !== file.fileSize) {
        return {
          statusCode: 400,
          headers: CORS_HEADERS,
          body: JSON.stringify({ error: 'Uploaded object size does not match the record' }),
        };
      }
    } catch {
      return {
        statusCode: 400,
        headers: CORS_HEADERS,
        body: JSON.stringify({ error: 'Encrypted object has not been uploaded' }),
      };
    }

    await docClient.send(
      new TransactWriteCommand({TransactItems: [
        vault ? {Update: {TableName: process.env.USERS_TABLE, Key: {email: user.email},
          UpdateExpression: 'SET vaultState = :state, vaultRevision = :next' + (file.uploadReservation ? ', pendingFileUploads = pendingFileUploads - :one' : ''),
          ConditionExpression: 'attribute_exists(email) AND (vaultRevision = :revision OR (attribute_not_exists(vaultRevision) AND :revision = :zero))' + (file.uploadReservation ? ' AND pendingFileUploads >= :one' : ''),
          ExpressionAttributeValues: {...(file.uploadReservation ? {':one': 1} : {}), ':state': vault.encryptedState, ':next': vault.revision + 1, ':revision': vault.revision, ':zero': 0}}}
        : file.uploadReservation ? {Update: {TableName: process.env.USERS_TABLE, Key: {email: user.email}, UpdateExpression: 'SET pendingFileUploads = pendingFileUploads - :one', ConditionExpression: 'pendingFileUploads >= :one', ExpressionAttributeValues: {':one': 1}}} : {ConditionCheck: {TableName: process.env.USERS_TABLE, Key: {email: user.email}, ConditionExpression: 'attribute_exists(email)'}},
        {Update: {TableName: FILES_TABLE, Key: {fileId},
          UpdateExpression: (vault ? 'SET fileStatus = :status, confirmationDigest = :digest, confirmationRevision = :next' : 'SET fileStatus = :status') + (objectVersion ? ', s3VersionId = :version' : '') + ' REMOVE uploadReservation',
          ConditionExpression: (vault || file.uploadReservation ? 'ownerID = :ownerID AND fileStatus = :pending' : 'ownerID = :ownerID AND (attribute_not_exists(fileStatus) OR fileStatus = :pending OR fileStatus = :status)') + (file.uploadReservation ? ' AND attribute_exists(uploadReservation)' : ' AND attribute_not_exists(uploadReservation)'),
          ExpressionAttributeValues: {':status': 'uploaded', ':pending': 'pending', ':ownerID': file.ownerID, ...(objectVersion ? {':version': objectVersion} : {}), ...(vault ? {':digest': digest, ':next': vault.revision + 1} : {})}}},
      ]})
    );

    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({ success: true, fileId, ...(vault ? {revision: vault.revision + 1} : {}) }),
    };
  } catch (error: any) {
    if (error?.name === 'TransactionCanceledException') return {statusCode: 409, headers: CORS_HEADERS, body: JSON.stringify({error: 'File or folder state changed. Please retry.'})};
    console.error('Error confirming upload:', error);
    return {
      statusCode: 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'Internal server error' }),
    };
  }
};
