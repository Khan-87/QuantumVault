import { Context } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { finishDeletion } from './file-deletion';
const db = DynamoDBDocumentClient.from(new DynamoDBClient({maxAttempts: 2, requestHandler: {connectionTimeout: 2000, requestTimeout: 5000}}));
const s3 = new S3Client({maxAttempts: 2, requestHandler: {connectionTimeout: 2000, requestTimeout: 5000}});
const JOB = 'file-deletions';
// CDK reserves concurrency=1 for this worker. Only it can write its checkpoint.
// A crash can replay a page; deletion finalization is transactionally idempotent.
export const handler = async (_event?: unknown, context?: Pick<Context, 'getRemainingTimeInMillis'>) => {
  const stateTable = process.env.RECOVERY_STATE_TABLE;
  if (!stateTable) throw new Error('Recovery checkpoint table is not configured');
  const checkpoint = await db.send(new GetCommand({TableName: stateTable, Key: {jobId: JOB}, ConsistentRead: true}));
  let cursor: Record<string, any> | undefined = checkpoint.Item?.cursor;
  let failures = 0;
  let pages = 0;
  do {
    // Bound each invocation even without a Lambda context (e.g. a test runner).
    if (pages >= 100 || (context && context.getRemainingTimeInMillis() < 60_000)) break;
    const page = await db.send(new ScanCommand({TableName: process.env.FILES_TABLE,
      Limit: 10,
      FilterExpression: 'fileStatus IN (:deleting, :deleted)',
      ExpressionAttributeValues: {':deleting': 'deleting', ':deleted': 'deleted'},
      ProjectionExpression: 'fileId', ExclusiveStartKey: cursor}));
    for (const candidate of page.Items || []) {
      try {
        // Discovery is not authority: re-read the canonical record before work.
        const {Item} = await db.send(new GetCommand({TableName: process.env.FILES_TABLE, Key: {fileId: candidate.fileId}, ConsistentRead: true}));
        if (!Item || !['deleting', 'deleted'].includes(Item.fileStatus)) continue;
        if (!Item.deletionOwnerEmail) throw new Error('Deletion has no recovery account');
        await finishDeletion(db, s3, Item, Item.deletionOwnerEmail);
      } catch {
        failures++;
        console.error('File deletion recovery failed', candidate.fileId);
      }
    }
    cursor = page.LastEvaluatedKey;
    // Failed rows remain discoverable on the next full pass. Do not let one
    // inaccessible object starve every subsequent page of recovery work.
    await db.send(new PutCommand({TableName: stateTable, Item: {
      jobId: JOB, ...(cursor ? {cursor} : {}), updatedAt: new Date().toISOString(),
    }}));
    pages++;
  } while (cursor);
  if (failures) throw new Error(`${failures} deletions require another recovery attempt`);
};
