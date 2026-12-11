import {mockClient} from 'aws-sdk-client-mock';
import {DynamoDBDocumentClient, GetCommand, PutCommand, ScanCommand, TransactWriteCommand} from '@aws-sdk/lib-dynamodb';
import {S3Client, HeadObjectCommand, DeleteObjectCommand} from '@aws-sdk/client-s3';
import {ownerIdForEmail} from '../lambdas/auth-utils';
import {finishDeletion} from '../lambdas/file-deletion';
import {handler} from '../lambdas/recover-file-deletions';
const db = DynamoDBDocumentClient.from(new (require('@aws-sdk/client-dynamodb').DynamoDBClient)({}));
const s3 = new S3Client({});
const d = mockClient(DynamoDBDocumentClient), s = mockClient(S3Client);
const file = {fileId: 'file', ownerID: ownerIdForEmail('alice@example.com'), fileStatus: 'deleting', fileSize: 10, s3CiphertextKey: 'key', deletionOwnerEmail: 'alice@example.com'};
beforeEach(() => { d.reset(); s.reset(); d.on(TransactWriteCommand).resolves({}); d.on(PutCommand).resolves({}); });
it('finishes after S3 was already deleted by an interrupted request', async () => {
  s.on(HeadObjectCommand).rejects(Object.assign(new Error(), {name: 'NotFound'}));
  d.on(GetCommand, {TableName:process.env.USERS_TABLE}).resolves({Item:{email:file.deletionOwnerEmail}});
  await finishDeletion(db, s3, file, file.deletionOwnerEmail);
  expect(s.commandCalls(DeleteObjectCommand)).toHaveLength(0);
  expect(d.commandCalls(TransactWriteCommand)).toHaveLength(1);
});
it('does not release quota on S3 access errors', async () => {
  s.on(HeadObjectCommand).rejects(Object.assign(new Error('denied'), {name: 'AccessDenied'}));
  await expect(finishDeletion(db, s3, file, file.deletionOwnerEmail)).rejects.toThrow('denied');
  expect(d.commandCalls(TransactWriteCommand)).toHaveLength(0);
});
it('cleans a late PUT without releasing quota a second time', async () => {
  s.on(HeadObjectCommand).resolves({}); s.on(DeleteObjectCommand).resolves({});
  await finishDeletion(db, s3, {...file, fileStatus: 'deleted'}, file.deletionOwnerEmail);
  expect(s.commandCalls(DeleteObjectCommand)).toHaveLength(1);
  expect(d.commandCalls(TransactWriteCommand)).toHaveLength(0);
});
it('does not accumulate delete markers when a tombstone object is absent', async () => {
  s.on(HeadObjectCommand).rejects(Object.assign(new Error(), {name: 'NotFound'}));
  await finishDeletion(db, s3, {...file, fileStatus: 'deleted'}, file.deletionOwnerEmail);
  expect(s.commandCalls(DeleteObjectCommand)).toHaveLength(0);
});
it('paginates discovery and rechecks records before cleanup', async () => {
  d.on(ScanCommand).resolvesOnce({Items: [{fileId: 'stale'}], LastEvaluatedKey: {fileId: 'stale'}}).resolvesOnce({Items: [{fileId: 'file'}]});
  d.on(GetCommand).resolvesOnce({}).resolvesOnce({Item: {...file, fileStatus: 'uploaded'}}).resolvesOnce({Item: file});
  s.on(HeadObjectCommand).rejects(Object.assign(new Error(), {name: 'NotFound'}));
  d.on(GetCommand, {TableName:process.env.USERS_TABLE}).resolves({Item:{email:file.deletionOwnerEmail}});
  await handler();
  expect(d.commandCalls(ScanCommand)).toHaveLength(2);
  expect(d.commandCalls(TransactWriteCommand)).toHaveLength(1);
  expect(d.commandCalls(GetCommand).every(c => c.args[0].input.ConsistentRead)).toBe(true);
});

it('resumes saved progress and checkpoints before yielding for timeout', async () => {
  const saved = {fileId: 'earlier'}, next = {fileId: 'later'};
  d.on(GetCommand).resolves({Item: {cursor: saved}});
  d.on(ScanCommand).resolves({Items: [], LastEvaluatedKey: next});
  let calls = 0;
  await handler({}, {getRemainingTimeInMillis: () => ++calls === 1 ? 120000 : 1000});
  expect(d.commandCalls(ScanCommand)).toHaveLength(1);
  expect(d.commandCalls(ScanCommand)[0].args[0].input.ExclusiveStartKey).toEqual(saved);
  expect(d.commandCalls(PutCommand)[0].args[0].input.Item?.cursor).toEqual(next);
});
it('does not move the cursor if an invocation starts near its deadline', async () => {
  d.on(GetCommand).resolves({Item: {cursor: {fileId: 'saved'}}});
  await handler({}, {getRemainingTimeInMillis: () => 1000});
  expect(d.commandCalls(ScanCommand)).toHaveLength(0);
  expect(d.commandCalls(PutCommand)).toHaveLength(0);
});
it('resets progress at the end so failed objects are retried on a later pass', async () => {
  d.on(GetCommand).resolvesOnce({}).resolvesOnce({Item: file});
  d.on(ScanCommand).resolves({Items: [{fileId: file.fileId}]});
  s.on(HeadObjectCommand).rejects(new Error('offline'));
  await expect(handler()).rejects.toThrow('1 deletions');
  expect(d.commandCalls(PutCommand)[0].args[0].input.Item?.cursor).toBeUndefined();
  expect(d.commandCalls(TransactWriteCommand)).toHaveLength(0);
});
it('fails rather than pretending progress was saved when checkpoint persistence fails', async () => {
  d.on(GetCommand).resolves({});
  d.on(ScanCommand).resolves({Items: [], LastEvaluatedKey: {fileId: 'next'}});
  d.on(PutCommand).rejects(new Error('checkpoint unavailable'));
  await expect(handler()).rejects.toThrow('checkpoint unavailable');
  expect(d.commandCalls(ScanCommand)).toHaveLength(1);
});

it('does not debit a newly registered account for an old file deletion', async () => {
 s.on(HeadObjectCommand).rejects(Object.assign(new Error(),{name:'NotFound'}));
 d.on(GetCommand).resolves({Item:{email:file.deletionOwnerEmail,accountId:'replacement',storageUsed:100,pendingFileDeletes:1}});
 await finishDeletion(db,s3,file,file.deletionOwnerEmail);
 expect(d.commandCalls(TransactWriteCommand)).toHaveLength(0);
});
