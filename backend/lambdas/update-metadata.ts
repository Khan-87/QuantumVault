import { accountWriteClient } from './account-write-guard';
import { APIGatewayProxyHandler } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { CORS_HEADERS, ownerIdForEmail, verifyAccountSession } from './auth-utils';
const baseDb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const reply = (statusCode: number, body: object) => ({ statusCode, headers: CORS_HEADERS, body: JSON.stringify(body) });
export const handler: APIGatewayProxyHandler = async event => {
  const user = await verifyAccountSession((event.headers.Authorization || event.headers.authorization || '').replace(/^Bearer /, ''), process.env.JWT_SECRET!);
  if (!user?.email) return reply(401, { error: 'Invalid token' });
  const db = accountWriteClient(baseDb, user!.email!, user!.sessionVersion ?? 0, user!.accountId);
  try {
    const { encryptedMetadata, previousMetadata } = JSON.parse(event.body || '{}');
    const fileId = event.pathParameters?.fileId;
    if (!fileId || typeof encryptedMetadata !== 'string' || encryptedMetadata.length < 40 || encryptedMetadata.length > 32768 || typeof previousMetadata !== 'string') return reply(400, { error: 'Invalid metadata' });
    const actor = ownerIdForEmail(user.email, user.accountId);
    await db.send(new UpdateCommand({
      TableName: process.env.FILES_TABLE, Key: { fileId },
      UpdateExpression: 'SET encryptedMetadata = :metadata',
      ConditionExpression: 'ownerID = :owner AND encryptedMetadata = :previous AND fileStatus = :uploaded',
      ExpressionAttributeValues: { ':owner': actor, ':metadata': encryptedMetadata, ':previous': previousMetadata, ':uploaded': 'uploaded' },
    }));
    return reply(200, { success: true });
  } catch (error: any) {
    if (error?.name === 'ConditionalCheckFailedException') return reply(409, { error: 'File or access changed. Refresh before retrying.' });
    return reply(error instanceof SyntaxError ? 400 : 500, { error: 'Could not update metadata' });
  }
};
