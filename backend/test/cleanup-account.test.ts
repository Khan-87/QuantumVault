import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, GetCommand, ScanCommand, DeleteCommand, PutCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { S3Client, ListObjectVersionsCommand, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { cleanupPage, handler } from '../lambdas/cleanup-account';
import { ownerIdForEmail } from '../lambdas/auth-utils';
const db = mockClient(DynamoDBDocumentClient), s3=mockClient(S3Client);
const email='person@example.com', job={jobId:'job',email,createdAt:1,notBefore:0,status:'pending'};
beforeEach(() => {db.reset();s3.reset();process.env.ACCOUNT_DELETION_JOBS_TABLE='jobs';db.on(GetCommand).resolves({Item:{deletionState:'pending',deletionJobId:'job',sessionVersion:1}});db.on(PutCommand).resolves({});db.on(DeleteCommand).resolves({});db.on(TransactWriteCommand).resolves({});s3.on(ListObjectVersionsCommand).resolves({});s3.on(DeleteObjectsCommand).resolves({});});
test('deletes only owned files using strongly consistent pages and persists pagination', async () => {
 db.on(ScanCommand).resolves({Items:[{fileId:'owned',ownerID:ownerIdForEmail(email),s3CiphertextKey:`vaults/${ownerIdForEmail(email)}/own-key`},{fileId:'foreign',ownerID:'other',s3CiphertextKey:'other-key'}],LastEvaluatedKey:{fileId:'next'}});
 await cleanupPage(job);
 expect(db.commandCalls(DeleteCommand).map(c=>c.args[0].input.Key)).toEqual([{fileId:'owned'}]);
 expect(s3.commandCalls(ListObjectVersionsCommand)[0].args[0].input.Prefix).toBe(`vaults/${ownerIdForEmail(email)}/own-key`);
 expect(db.commandCalls(ScanCommand)[0].args[0].input.ConsistentRead).toBe(true);
 expect(db.commandCalls(PutCommand)[0].args[0].input.Item).toMatchObject({phase:0,cursor:{fileId:'next'}});
});
test('preserves metadata and checkpoint after partial storage failure', async () => {
 db.on(ScanCommand).resolves({Items:[{fileId:'owned',ownerID:ownerIdForEmail(email),s3CiphertextKey:`vaults/${ownerIdForEmail(email)}/own-key`}]});
 s3.on(ListObjectVersionsCommand).resolves({Versions:[{Key:`vaults/${ownerIdForEmail(email)}/own-key`,VersionId:'1'}]});
 s3.on(DeleteObjectsCommand).resolves({Errors:[{Key:'own-key',Code:'AccessDenied'}]});
 await expect(cleanupPage(job)).rejects.toThrow('retry required');
 expect(db.commandCalls(DeleteCommand)).toHaveLength(0);expect(db.commandCalls(PutCommand)).toHaveLength(0);
});
test('removes outgoing/incoming shares while leaving unrelated shares alone', async () => {
 db.on(ScanCommand).resolves({Items:[{fileId:'a',ownerEmail:email,recipient:'other'},{fileId:'b',ownerEmail:'other',recipient:email},{fileId:'c',ownerEmail:'other',recipient:'third'}]});
 await cleanupPage({...job,phase:1});
 expect(db.commandCalls(DeleteCommand).map(c=>c.args[0].input.Key?.fileId)).toEqual(['a','b']);
});
test('rejects cleanup for a different account incarnation', async () => {
 db.on(GetCommand).resolves({Item:{deletionState:'pending',deletionJobId:'new-job'}});
 await expect(cleanupPage(job)).rejects.toThrow('ownership');expect(db.commandCalls(ScanCommand)).toHaveLength(0);
});
test('removes the user instead of reserving the email and anonymizes the final storage check', async () => {
 await cleanupPage({...job,phase:5});
 const writes=db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems!;
 expect(writes[0].Delete?.Key).toEqual({email});
 expect(writes[0].Delete?.ConditionExpression).toContain('deletionJobId = :job');
 const monitor = writes[1].Put!.Item!;
 expect(monitor).toMatchObject({storageOnly:true,ownerID:ownerIdForEmail(email),status:'monitoring'});
 expect(monitor.email).toBeUndefined();expect(monitor.cursor).toBeUndefined();
});

test('a held scheduler lease prevents another worker from running', async () => {
 db.on(UpdateCommand).rejects(Object.assign(new Error(),{name:'ConditionalCheckFailedException'}));
 await handler({}, {getRemainingTimeInMillis:()=>300000});
 expect(db.commandCalls(ScanCommand)).toHaveLength(0);
});
test('a cleanup error leaves the job replayable and releases the scheduler lease', async () => {
 db.on(UpdateCommand).resolves({Attributes:{}});
 db.on(ScanCommand).resolves({Items:[job]});
 db.on(GetCommand).resolves({Item:{...job, deletionJobId:'different',deletionState:'pending'}});
 await expect(handler({}, {getRemainingTimeInMillis:()=>300000})).rejects.toThrow('require retry');
 const calls=db.commandCalls(UpdateCommand);
 expect(calls.at(-1)?.args[0].input.UpdateExpression).toContain('leaseUntil = :zero');
 expect(db.commandCalls(PutCommand)).toHaveLength(0);
});

test('retains a durable monitor for legacy keys before removing their file metadata', async () => {
 db.on(ScanCommand).resolves({Items:[{fileId:'legacy',ownerID:ownerIdForEmail(email),s3WrappedKeyRef:'legacy/old-key'}]});
 await cleanupPage(job);
 const ref=db.commandCalls(PutCommand)[0].args[0].input.Item!;
 expect(ref).toMatchObject({parentJobId:'job',objectKey:'legacy/old-key',storageOnly:true,status:'monitoring'});
 expect(db.commandCalls(DeleteCommand)[0].args[0].input.Key).toEqual({fileId:'legacy'});
});

test('old storage cleanup never reads or writes a replacement account or scans its shares', async () => {
 const oldOwner = ownerIdForEmail(email, 'old-generation');
 db.on(GetCommand).resolves({Item:{accountId:'new-generation'}});
 await cleanupPage({jobId:'job', ownerID:oldOwner, createdAt:1,notBefore:0,status:'monitoring',storageOnly:true,finalCheckAt:1});
 expect(db.commandCalls(GetCommand)).toHaveLength(0);
 expect(db.commandCalls(ScanCommand)).toHaveLength(0);
 expect(s3.commandCalls(ListObjectVersionsCommand)[0].args[0].input.Prefix).toBe(`vaults/${oldOwner}/`);
 expect(db.commandCalls(DeleteCommand)[0].args[0].input).toMatchObject({TableName:'jobs',Key:{jobId:'job'}});
});
test('a failed final object cleanup preserves its operational job for retry', async () => {
 const ownerID = ownerIdForEmail(email, 'old-generation');
 s3.on(ListObjectVersionsCommand).resolves({Versions:[{Key:`vaults/${ownerID}/object`,VersionId:'1'}]});
 s3.on(DeleteObjectsCommand).resolves({Errors:[{Code:'AccessDenied'}]});
 await expect(cleanupPage({jobId:'job',ownerID,createdAt:1,notBefore:0,status:'monitoring',storageOnly:true,finalCheckAt:1})).rejects.toThrow('incomplete');
 expect(db.commandCalls(DeleteCommand)).toHaveLength(0);
});
test('deletes only the old generation file namespace before releasing an email', async () => {
 const ownerID=ownerIdForEmail(email,'old'), replacement=ownerIdForEmail(email,'new');
 db.on(GetCommand).resolves({Item:{accountId:'old',deletionState:'pending',deletionJobId:'job'}});
 db.on(ScanCommand).resolves({Items:[{fileId:'old-file',ownerID},{fileId:'new-file',ownerID:replacement}]});
 await cleanupPage({...job,ownerID});
 expect(db.commandCalls(DeleteCommand).map(c=>c.args[0].input.Key)).toEqual([{fileId:'old-file'}]);
});
test('legacy object monitoring expires without an email or account reservation', async () => {
 await cleanupPage({jobId:'legacy-job',objectKey:'legacy/object',storageOnly:true,createdAt:1,notBefore:0,status:'monitoring',finalCheckAt:1});
 expect(db.commandCalls(GetCommand)).toHaveLength(0);
 expect(db.commandCalls(DeleteCommand)[0].args[0].input).toMatchObject({TableName:'jobs',Key:{jobId:'legacy-job'}});
});
