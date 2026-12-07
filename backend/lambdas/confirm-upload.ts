import { APIGatewayProxyHandler } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { CORS_HEADERS, ownerIdForEmail, verifyJwt } from './auth-utils';

const ddbClient = new DynamoDBClient({});
const docClient = DynamoDBDocumentClient.from(ddbClient);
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

    try {
      const head = await s3Client.send(
        new HeadObjectCommand({ Bucket: BUCKET_NAME, Key: file.s3CiphertextKey })
      );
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
      new UpdateCommand({
        TableName: FILES_TABLE,
        Key: { fileId },
        UpdateExpression: 'set fileStatus = :status',
        ConditionExpression: 'ownerID = :ownerID',
        ExpressionAttributeValues: {
          ':status': 'uploaded',
          ':ownerID': file.ownerID,
        },
      })
    );

    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({ success: true, fileId }),
    };
  } catch (error: any) {
    console.error('Error confirming upload:', error);
    return {
      statusCode: 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'Internal server error' }),
    };
  }
};
