import { APIGatewayProxyHandler } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { CORS_HEADERS, ownerIdForEmail, verifyAccountSession } from './auth-utils';

const ddbClient = new DynamoDBClient({});
const docClient = DynamoDBDocumentClient.from(ddbClient);
const FILES_TABLE = process.env.FILES_TABLE || 'QuantumVault-Files';
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) throw new Error('JWT_SECRET environment variable is required');

/**
 * List the authenticated user's file records.
 *
 * Only client-relevant fields are returned; S3 object keys stay server-side.
 * Filenames live inside `encryptedMetadata` and are decrypted in the browser.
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

  try {
    let cursor: Record<string, any> | undefined;
    if (event.queryStringParameters?.cursor) {
      try {
        cursor = JSON.parse(Buffer.from(event.queryStringParameters.cursor, 'base64url').toString('utf8'));
        if (!cursor || typeof cursor.fileId !== 'string' || cursor.ownerID !== ownerIdForEmail(user.email, user.accountId)) throw new Error();
      } catch { return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Invalid cursor' }) }; }
    }
    const result = await docClient.send(
      new QueryCommand({
        TableName: FILES_TABLE,
        IndexName: 'ownerID-index',
        Limit: 100,
        ExclusiveStartKey: cursor,
        KeyConditionExpression: 'ownerID = :ownerID',
        ExpressionAttributeValues: {
          ':ownerID': ownerIdForEmail(user.email, user.accountId),
        },
        ProjectionExpression:
          'fileId, fileSize, encryptedMetadata, wrappedKey, fileStatus, uploadTimestamp, lastAccessedAt',
      })
    );

    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({ files: (result.Items || []).filter(file => file.fileStatus !== 'deleted' && file.fileStatus !== 'deleting'), cursor: result.LastEvaluatedKey ? Buffer.from(JSON.stringify(result.LastEvaluatedKey)).toString('base64url') : undefined }),
    };
  } catch (error: any) {
    console.error('Error listing files:', error);
    return {
      statusCode: 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'Internal server error' }),
    };
  }
};
