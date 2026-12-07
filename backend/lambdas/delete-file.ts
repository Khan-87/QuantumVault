import { APIGatewayProxyHandler } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, DeleteCommand, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { CORS_HEADERS, ownerIdForEmail, verifyJwt } from './auth-utils';
import { initializeUsage } from './storage-quota';

const ddbClient = new DynamoDBClient({});
const docClient = DynamoDBDocumentClient.from(ddbClient);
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

  const user = verifyJwt(authHeader.substring(7), JWT_SECRET);
  if (!user?.email) {
    return {
      statusCode: 401,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'Invalid token' }),
    };
  }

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

    if (file.ownerID !== ownerIdForEmail(user.email)) {
      return {
        statusCode: 403,
        headers: CORS_HEADERS,
        body: JSON.stringify({ error: 'Access denied' }),
      };
    }

    await initializeUsage(docClient, user.email, file.ownerID);

    if (file.s3CiphertextKey) {
      try {
        await s3Client.send(
          new DeleteObjectCommand({ Bucket: BUCKET_NAME, Key: file.s3CiphertextKey })
        );
      } catch (err) {
        // Preserve the record so cleanup can be retried.
        throw new Error('Storage deletion failed; file metadata retained for retry');
      }
    }

    // Legacy v1 records stored the wrapped key as a separate object.
    if (file.s3WrappedKeyRef) {
      try {
        await s3Client.send(
          new DeleteObjectCommand({ Bucket: BUCKET_NAME, Key: file.s3WrappedKeyRef })
        );
      } catch (err) {
        throw new Error('Key envelope deletion failed; file metadata retained for retry');
      }
    }

    const { Item: account } = await docClient.send(new GetCommand({ TableName: process.env.USERS_TABLE, Key: { email: user.email }, ConsistentRead: true }));
    if (typeof account?.storageUsed === 'number') {
      await docClient.send(new TransactWriteCommand({ TransactItems: [{ Delete: {
        TableName: FILES_TABLE, Key: { fileId }, ConditionExpression: 'ownerID = :owner', ExpressionAttributeValues: { ':owner': file.ownerID },
      } }, { Update: {
        TableName: process.env.USERS_TABLE, Key: { email: user.email },
        UpdateExpression: 'SET storageUsed = storageUsed - :size', ConditionExpression: 'storageUsed >= :size',
        ExpressionAttributeValues: { ':size': file.fileSize || 0 },
      } }] }));
    } else await docClient.send(
      new DeleteCommand({ TableName: FILES_TABLE, Key: { fileId } })
    );

    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({ success: true, fileId }),
    };
  } catch (error: any) {
    console.error('Error deleting file:', error);
    return {
      statusCode: 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'Internal server error' }),
    };
  }
};
