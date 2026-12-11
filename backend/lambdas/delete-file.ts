import { accountWriteClient } from './account-write-guard';
import { APIGatewayProxyHandler } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { CORS_HEADERS, ownerIdForEmail, verifyAccountSession } from './auth-utils';
import { finishDeletion } from './file-deletion';
import { initializeUsage } from './storage-quota';

const ddbClient = new DynamoDBClient({});
const baseDb = DynamoDBDocumentClient.from(ddbClient);
const s3Client = new S3Client({});

const FILES_TABLE = process.env.FILES_TABLE || 'QuantumVault-Files';
const BUCKET_NAME = process.env.BUCKET_NAME || '';
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) throw new Error('JWT_SECRET environment variable is required');

/**
 * Remove a file from the active vault. The bucket retains prior object versions.
 *
 * Accepts `DELETE /files/{fileId}` and the older `POST /files/delete`.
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

    await initializeUsage(docClient, user.email, file.ownerID);

    // Reserve deletion before touching S3. Migration cannot start while this
    // reservation is present, and a failed deletion can safely be retried.
    if (file.fileStatus !== 'deleting' && file.fileStatus !== 'deleted') {
      await docClient.send(new TransactWriteCommand({TransactItems: [
        {Update: {TableName: process.env.USERS_TABLE, Key: {email: user.email}, UpdateExpression: (file.uploadReservation ? 'SET pendingFileUploads = pendingFileUploads - :one ' : '') + 'ADD pendingFileDeletes :one', ConditionExpression: 'attribute_exists(email)' + (file.uploadReservation ? ' AND pendingFileUploads >= :one' : ''), ExpressionAttributeValues: {':one': 1}}},
        {Update: {TableName: FILES_TABLE, Key: {fileId}, UpdateExpression: 'SET fileStatus = :deleting, deletionOwnerEmail = :email REMOVE uploadReservation', ConditionExpression: 'ownerID = :owner AND (attribute_not_exists(fileStatus) OR fileStatus <> :deleting) AND (attribute_not_exists(fileStatus) OR fileStatus <> :deleted)' + (file.uploadReservation ? ' AND attribute_exists(uploadReservation)' : ' AND attribute_not_exists(uploadReservation)'), ExpressionAttributeValues: {':owner': file.ownerID, ':deleting': 'deleting', ':deleted': 'deleted', ':email': user.email}}},
      ]}));
    }

    await finishDeletion(docClient, s3Client, {...file, fileId}, user.email);

    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({ success: true, fileId }),
    };
  } catch (error: any) {
    if (error?.name === 'TransactionCanceledException') return {statusCode: 409, headers: CORS_HEADERS, body: JSON.stringify({error: 'File or folder state changed. Please retry.'})};
    console.error('Error deleting file:', error);
    return {
      statusCode: 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'Internal server error' }),
    };
  }
};
