import { createHash, randomUUID } from 'crypto';
import { Context } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand, GetCommand, DeleteCommand, PutCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { S3Client, ListObjectVersionsCommand, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { ownerIdForEmail } from './auth-utils';

const db = DynamoDBDocumentClient.from(new DynamoDBClient({maxAttempts: 2, requestHandler: {connectionTimeout: 2000, requestTimeout: 5000}}));
const s3 = new S3Client({maxAttempts: 2, requestHandler: {connectionTimeout: 2000, requestTimeout: 5000}});
type Job = {jobId: string; email?: string; ownerID?: string; storageOnly?: boolean; finalCheckAt?: number; createdAt: number; notBefore: number; phase?: number; cursor?: Record<string, any>; status: string; objectKey?: string; parentJobId?: string};
const now = () => Math.floor(Date.now() / 1000);
const table = () => process.env.ACCOUNT_DELETION_JOBS_TABLE!;

/** General-purpose S3 buckets list keys lexically. Drain the exact key from the first
 * page before any longer adjacent keys; do not retain markers for deleted versions. */
export async function deleteObjectVersions(s3: S3Client, bucket: string, key: string): Promise<void> {
  while (true) {
    const page = await s3.send(new ListObjectVersionsCommand({ Bucket: bucket, Prefix: key, MaxKeys: 1000 }));
    const objects = [...(page.Versions || []), ...(page.DeleteMarkers || [])]
      .filter(item => item.Key === key).map(item => ({ Key: item.Key!, VersionId: item.VersionId! }));
    if (!objects.length) return;
    if (objects.some(item => !item.VersionId)) throw new Error('Storage version is missing');
    const result = await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objects, Quiet: true } }));
    if (result.Errors?.length) throw new Error('Storage deletion incomplete; retry required');
  }
}

/** One checkpointed page per call; a crash replays only the current page. No GSI is used. */
export async function cleanupPage(job: Job): Promise<void> {
  // After account removal, only immutable old object keys/prefixes may be touched.
  // These short-lived operational jobs contain no email, credentials or profile.
  if (job.storageOnly) {
    if (job.objectKey) await deleteObjectVersions(s3, process.env.BUCKET_NAME!, job.objectKey);
    else if (!await drainPrefix(job.ownerID!)) return;
    if (now() >= (job.finalCheckAt || 0)) await db.send(new DeleteCommand({TableName: table(), Key: {jobId: job.jobId}}));
    else await save({...job, notBefore: job.finalCheckAt!});
    return;
  }
  if (!job.email) throw new Error('Deletion account is missing');
  const {Item: account} = await db.send(new GetCommand({TableName: process.env.USERS_TABLE, Key: {email: job.email}, ConsistentRead: true}));
  if (!account || account.deletionJobId !== (job.parentJobId || job.jobId) || !account.deletionState) throw new Error('Deletion ownership changed');
  if (job.objectKey) {
    await deleteObjectVersions(s3, process.env.BUCKET_NAME!, job.objectKey);
    await save({...job, notBefore: now() + 86400});
    return;
  }
  const owner = ownerIdForEmail(job.email, account.accountId), phase = job.phase || 0;
  if (job.ownerID && job.ownerID !== owner) throw new Error('Deletion ownership changed');
  let cursor: Record<string, any> | undefined;
  if (phase < 4) {
    const names = [process.env.FILES_TABLE, process.env.SHARES_TABLE, process.env.FOLDER_SHARES_TABLE, process.env.FOLDER_FILE_KEYS_TABLE];
    const page = await db.send(new ScanCommand({TableName: names[phase], ConsistentRead: true, Limit: 25, ExclusiveStartKey: job.cursor}));
    for (const row of page.Items || []) {
      let key: Record<string, any> | undefined;
      if (phase === 0 && row.ownerID === owner) {
        // Metadata remains until *all* versions are removed. A failed operation is replayable.
        for (const objectKey of [row.s3CiphertextKey, row.s3WrappedKeyRef]) {
          if (typeof objectKey === 'string' && objectKey) {
            // Legacy objects outside the account prefix also need persistent late-upload monitoring.
            if (!objectKey.startsWith(`vaults/${owner}/`)) {
              await save({jobId: `${job.jobId}:object:${createHash('sha256').update(objectKey).digest('hex')}`, parentJobId: job.jobId,
                createdAt: job.createdAt, objectKey, storageOnly: true, finalCheckAt: job.createdAt + 86400, status: 'monitoring', notBefore: job.createdAt + 86400});
            }
            await deleteObjectVersions(s3, process.env.BUCKET_NAME!, objectKey);
          }
        }
        key = {fileId: row.fileId};
      } else if (phase === 1 && (row.ownerEmail === job.email || row.recipient === job.email)) key = {fileId: row.fileId, recipient: row.recipient};
      else if (phase === 2 && (row.ownerEmail === job.email || row.recipient === job.email)) key = {shareId: row.shareId, recipient: row.recipient};
      else if (phase === 3 && typeof row.grantId === 'string' && (row.grantId.startsWith(owner + ':') || row.grantId.endsWith(':' + job.email))) key = {fileId: row.fileId, grantId: row.grantId};
      if (key) await db.send(new DeleteCommand({TableName: names[phase], Key: key}));
    }
    cursor = page.LastEvaluatedKey;
  } else if (phase === 4) {
    if (!await drainPrefix(owner)) { await save({...job, phase}); return; }
  } else {
    for (const prefix of ['email', 'password-change', 'password-recovery', 'account-deletion']) {
      await db.send(new DeleteCommand({TableName: process.env.VERIFICATION_TABLE, Key: {id: `${prefix}#${job.email}`}}));
    }
    // Remove the account itself. Signup uses an attribute-not-exists transaction,
    // so the address becomes reusable only after all metadata phases succeeded.
    const next: Job = {jobId: job.jobId, ownerID: owner, createdAt: job.createdAt,
      storageOnly: true, status: 'monitoring', notBefore: job.createdAt + 86400, finalCheckAt: job.createdAt + 86400};
    await db.send(new TransactWriteCommand({TransactItems: [
      {Delete: {TableName: process.env.USERS_TABLE, Key: {email: job.email}, ConditionExpression: 'deletionJobId = :job AND attribute_exists(deletionState)', ExpressionAttributeValues: {':job': job.jobId}}},
      {Put: {TableName: table(), Item: next}},
    ]}));
    return;
  }
  const next = {...job, status: 'cleaning', phase: cursor ? phase : phase + 1};
  if (cursor) next.cursor = cursor; else delete next.cursor;
  await save(next);
}
/** Drain the first version page; deleting pagination markers cannot strand old versions. */
async function drainPrefix(owner: string): Promise<boolean> {
  if (!/^[a-f0-9]{64}$/.test(owner || '')) throw new Error('Invalid deletion namespace');
  const prefix = `vaults/${owner}/`;
  const page = await s3.send(new ListObjectVersionsCommand({Bucket: process.env.BUCKET_NAME, Prefix: prefix, MaxKeys: 1000}));
  const objects = [...(page.Versions || []), ...(page.DeleteMarkers || [])];
  if (objects.some(row => !row.Key?.startsWith(prefix) || !row.VersionId)) throw new Error('Invalid storage listing');
  if (objects.length) {
    const result = await s3.send(new DeleteObjectsCommand({Bucket: process.env.BUCKET_NAME, Delete: {Objects: objects.map(row => ({Key: row.Key!, VersionId: row.VersionId!})), Quiet: true}}));
    if (result.Errors?.length) throw new Error('Storage cleanup incomplete');
    return false;
  }
  if (page.IsTruncated) throw new Error('Empty truncated storage listing');
  return true;
}
async function save(job: Job) { await db.send(new PutCommand({TableName: table(), Item: job})); }

/** Scheduled only. A durable lease serializes invocations, including scheduler retries. */
export const handler = async (_event: unknown, context: Pick<Context, 'getRemainingTimeInMillis'>) => {
  const lease = randomUUID();
  let checkpoint;
  try {
    checkpoint = await db.send(new UpdateCommand({TableName: table(), Key: {jobId: '__schedule__'},
      UpdateExpression: 'SET leaseOwner = :owner, leaseUntil = :until',
      ConditionExpression: 'attribute_not_exists(leaseUntil) OR leaseUntil < :now',
      ExpressionAttributeValues: {':owner': lease, ':until': now() + 360, ':now': now()}, ReturnValues: 'ALL_NEW'}));
  } catch (error: any) { if (error?.name === 'ConditionalCheckFailedException') return; throw error; }
  let cursor = checkpoint.Attributes?.cursor;
  try {
    const page = await db.send(new ScanCommand({TableName: table(), ConsistentRead: true, Limit: 25, ExclusiveStartKey: cursor}));
    let failures = 0;
    for (const candidate of page.Items || []) {
      if (context.getRemainingTimeInMillis() < 60_000) return; // replay this scheduler page
      if (candidate.jobId === '__schedule__' || candidate.notBefore > now()) continue;
      try {
        const {Item} = await db.send(new GetCommand({TableName: table(), Key: {jobId: candidate.jobId}, ConsistentRead: true}));
        if (!Item || Item.notBefore > now()) continue;
        await cleanupPage(Item as Job);
      } catch (error: any) {
        failures++;
        console.error('Account cleanup needs retry', {jobId: candidate.jobId, errorName: error?.name || 'UnknownError'});
      }
    }
    cursor = page.LastEvaluatedKey;
    if (failures) throw new Error('Account cleanup jobs require retry');
  } finally {
    await db.send(new UpdateCommand({TableName: table(), Key: {jobId: '__schedule__'},
      UpdateExpression: 'SET leaseUntil = :zero' + (cursor ? ', #cursor = :cursor' : ' REMOVE #cursor'),
      ConditionExpression: 'leaseOwner = :owner', ExpressionAttributeNames: {'#cursor': 'cursor'}, ExpressionAttributeValues: {':zero': 0, ':owner': lease, ...(cursor ? {':cursor': cursor} : {})}}));
  }
};
