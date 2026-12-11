/* Explicit opt-in real-service test. Never accepts production resource names. */
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {execFileSync} = require('node:child_process');
const {DynamoDBClient, CreateTableCommand, DeleteTableCommand, waitUntilTableExists} = require('@aws-sdk/client-dynamodb');
const {DynamoDBDocumentClient, PutCommand, GetCommand} = require('@aws-sdk/lib-dynamodb');
const {S3Client, CreateBucketCommand, PutBucketVersioningCommand, PutPublicAccessBlockCommand, PutObjectCommand, ListObjectVersionsCommand, DeleteObjectsCommand, DeleteBucketCommand} = require('@aws-sdk/client-s3');

async function main() {
  if (!process.argv.includes('--run') || !/^\d{12}$/.test(process.env.QV_TEST_ACCOUNT || '')) {
    throw new Error('Opt in with QV_TEST_ACCOUNT=<your account ID> node scripts/check-recovery-aws.cjs --run');
  }
  const account = execFileSync('aws', ['sts', 'get-caller-identity', '--query', 'Account', '--output', 'text'], {encoding: 'utf8'}).trim();
  assert.equal(account, process.env.QV_TEST_ACCOUNT, 'AWS account mismatch');
  // Fixed project region; resource names are generated here, never supplied.
  process.env.AWS_REGION = 'us-east-1';
  const prefix = `qv-recovery-check-${randomUUID()}`;
  process.env.USERS_TABLE = `${prefix}-users`;
  process.env.FILES_TABLE = `${prefix}-files`;
  process.env.RECOVERY_STATE_TABLE = `${prefix}-progress`;
  process.env.BUCKET_NAME = prefix;
  process.env.JWT_SECRET = randomUUID();
  const ddb = new DynamoDBClient({region: 'us-east-1'});
  const db = DynamoDBDocumentClient.from(ddb);
  const s3 = new S3Client({region: 'us-east-1'});
  const createdTables = [];
  let createdBucket = false;
  try {
    for (const [name, key] of [[process.env.USERS_TABLE, 'email'], [process.env.FILES_TABLE, 'fileId'], [process.env.RECOVERY_STATE_TABLE, 'jobId']]) {
      await ddb.send(new CreateTableCommand({TableName: name, BillingMode: 'PAY_PER_REQUEST', AttributeDefinitions: [{AttributeName: key, AttributeType: 'S'}], KeySchema: [{AttributeName: key, KeyType: 'HASH'}]}));
      createdTables.push(name);
      await waitUntilTableExists({client: ddb, maxWaitTime: 120}, {TableName: name});
    }
    await s3.send(new CreateBucketCommand({Bucket: prefix})); createdBucket = true;
    await s3.send(new PutPublicAccessBlockCommand({Bucket: prefix, PublicAccessBlockConfiguration: {BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true}}));
    await s3.send(new PutBucketVersioningCommand({Bucket: prefix, VersioningConfiguration: {Status: 'Enabled'}}));
    const {signJwt, ownerIdForEmail} = require('../lambdas/auth-utils.js');
    const create = require('../lambdas/get-upload-url.js').handler;
    const confirm = require('../lambdas/confirm-upload.js').handler;
    const download = require('../lambdas/get-download-url.js').handler;
    const remove = require('../lambdas/delete-file.js').handler;
    const recover = require('../lambdas/recover-file-deletions.js').handler;
    const email = 'recovery-test@example.invalid';
    const token = signJwt({email}, process.env.JWT_SECRET);
    const fileId = randomUUID();
    const evt = body => ({headers: {Authorization: `Bearer ${token}`}, pathParameters: {fileId}, body: body ? JSON.stringify(body) : null});
    const call = (fn, body) => fn(evt(body), {}, () => {});
    const user = () => db.send(new GetCommand({TableName: process.env.USERS_TABLE, Key: {email}, ConsistentRead: true})).then(x => x.Item);
    await db.send(new PutCommand({TableName: process.env.USERS_TABLE, Item: {email, storageUsed: 0, vaultRevision: 0}}));
    const created = await call(create, {fileId, fileSize: 4, encryptedMetadata: 'opaque-test-metadata', wrappedKey: Buffer.alloc(1128).toString('base64')});
    assert.equal(created.statusCode, 200, created.body);
    const uploadUrl = JSON.parse(created.body).uploadUrl;
    assert.equal((await fetch(uploadUrl, {method: 'PUT', headers: {'Content-Type': 'application/octet-stream'}, body: Buffer.from([1, 2, 3, 4])})).status, 200);
    const vault = {encryptedState: 'opaque-test-snapshot'.repeat(4), revision: 0};
    const conflict = await call(confirm, {vault: {...vault, revision: 7}});
    assert.equal(conflict.statusCode, 409, conflict.body);
    assert.equal((await user()).pendingFileUploads, 1);
    const confirmed = await call(confirm, {vault});
    assert.equal(confirmed.statusCode, 200, confirmed.body);
    assert.equal((await call(confirm, {vault})).statusCode, 200);
    assert.equal((await user()).pendingFileUploads, 0);
    assert.equal((await user()).vaultRevision, 1);
    // Replay the original signed PUT, then verify downloads use the confirmed version.
    assert.equal((await fetch(uploadUrl, {method: 'PUT', headers: {'Content-Type': 'application/octet-stream'}, body: Buffer.from([9, 9, 9, 9])})).status, 200);
    const signed = await call(download);
    assert.equal(signed.statusCode, 200, signed.body);
    const bytes = Buffer.from(await (await fetch(JSON.parse(signed.body).downloadUrl)).arrayBuffer());
    assert.deepEqual(bytes, Buffer.from([1, 2, 3, 4]));
    const results = await Promise.all([call(remove), call(remove)]);
    assert(results.some(r => r.statusCode === 200), JSON.stringify(results));
    assert.equal((await user()).storageUsed, 0);
    assert.equal((await user()).pendingFileDeletes, 0);
    assert.equal((await call(download)).statusCode, 404);
    // Simulate a transfer completing after deletion, then run scheduled recovery.
    await s3.send(new PutObjectCommand({Bucket: prefix, Key: `vaults/${ownerIdForEmail(email)}/${fileId}/ciphertext.enc`, Body: Buffer.from([8, 8, 8, 8])}));
    await recover();
    assert.equal((await user()).storageUsed, 0);
    assert.equal((await user()).pendingFileDeletes, 0);
    assert.equal((await call(remove)).statusCode, 200);
    console.log('PASS: real DynamoDB transactions, confirmation replay, version-pinned download, concurrent deletion, and late-object recovery.');
    console.log('This does not validate deployed Lambda IAM, scheduling, or browser behavior.');
  } finally {
    // Only resources successfully created by this invocation are ever removed.
    if (createdBucket) {
      try {
        let page;
        do {
          page = await s3.send(new ListObjectVersionsCommand({Bucket: prefix}));
          const objects = [...(page.Versions || []), ...(page.DeleteMarkers || [])].map(x => ({Key: x.Key, VersionId: x.VersionId}));
          if (objects.length) {
            const result = await s3.send(new DeleteObjectsCommand({Bucket: prefix, Delete: {Objects: objects}}));
            if (result.Errors?.length) throw new Error('Test object cleanup failed');
          }
        } while (page.IsTruncated);
        await s3.send(new DeleteBucketCommand({Bucket: prefix}));
      } catch (error) { console.error(`Cleanup needed for test bucket ${prefix}: ${error.message}`); process.exitCode = 1; }
    }
    for (const TableName of createdTables) {
      try { await ddb.send(new DeleteTableCommand({TableName})); }
      catch (error) {console.error(`Cleanup needed for test table ${TableName}: ${error.message}`); process.exitCode = 1;}
    }
  }
}
main().catch(error => {console.error(error.message); process.exitCode = 1;});
