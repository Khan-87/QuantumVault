import { DynamoDBDocumentClient, GetCommand, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
/** Includes pending uploads and trash; ciphertext bytes, not plaintext sizes. */
export const STORAGE_QUOTA = 5 * 1024 * 1024 * 1024;
export async function initializeUsage(db: DynamoDBDocumentClient, email: string, ownerID: string) {
  const { Item } = await db.send(new GetCommand({ TableName: process.env.USERS_TABLE, Key: { email }, ConsistentRead: true }));
  if (!Item) throw new Error('Account not found');
  if (typeof Item.storageUsed === 'number') return;
  // One-time migration for existing accounts. All writes through the new API
  // initialize before reserving; the conditional write elects a single winner.
  let total = 0;
  let cursor: Record<string, any> | undefined;
  do {
    const page = await db.send(new ScanCommand({ TableName: process.env.FILES_TABLE, ConsistentRead: true, FilterExpression: 'ownerID = :owner AND (attribute_not_exists(fileStatus) OR fileStatus <> :deleted)', ExpressionAttributeValues: { ':owner': ownerID, ':deleted': 'deleted' }, ProjectionExpression: 'fileSize', ExclusiveStartKey: cursor }));
    total += (page.Items || []).reduce((n, file) => n + (file.fileSize || 0), 0);
    cursor = page.LastEvaluatedKey;
  } while (cursor);
  try {
    await db.send(new UpdateCommand({ TableName: process.env.USERS_TABLE, Key: { email }, UpdateExpression: 'SET storageUsed = :used', ConditionExpression: 'attribute_exists(email) AND attribute_not_exists(storageUsed)', ExpressionAttributeValues: { ':used': total } }));
  } catch (error: any) { if (error?.name !== 'ConditionalCheckFailedException') throw error; }
}
