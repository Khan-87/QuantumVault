import { mockClient } from 'aws-sdk-client-mock';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { DeleteObjectCommand, HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { signJwt, ownerIdForEmail } from '../lambdas/auth-utils';
import { handler as createFile } from '../lambdas/get-upload-url';
import { handler as confirmUpload } from '../lambdas/confirm-upload';
import { handler as getDownload } from '../lambdas/get-download-url';
import { handler as listFiles } from '../lambdas/list-files';
import { handler as deleteFile } from '../lambdas/delete-file';

const ddbMock = mockClient(DynamoDBDocumentClient);
const s3Mock = mockClient(S3Client);

const JWT_SECRET = process.env.JWT_SECRET!;
const ALICE = 'alice@example.com';
const BOB = 'bob@example.com';
const aliceToken = signJwt({ email: ALICE }, JWT_SECRET);
const bobToken = signJwt({ email: BOB }, JWT_SECRET);

const FILE_ID = '11111111-1111-4111-8111-111111111111';
const WRAPPED_KEY = Buffer.alloc(1128, 1).toString('base64');
const ENCRYPTED_METADATA = Buffer.from('encrypted metadata').toString('base64');

function event(overrides: Record<string, any> = {}, token = aliceToken) {
  return {
    headers: { Authorization: `Bearer ${token}` },
    body: null,
    pathParameters: null,
    queryStringParameters: null,
    ...overrides,
  } as any;
}

function jsonBody(response: any) {
  return JSON.parse(response.body);
}

/** Invoke a Lambda handler with the event/context/callback signature. */
function run(handler: any, evt: any): Promise<any> {
  ddbMock.on(GetCommand, { ProjectionExpression: 'deletionState, accountId' }).resolves({Item:{}});
  ddbMock.on(GetCommand, { ProjectionExpression: 'sessionVersion, deletionState, accountId' }).resolves({ Item: { sessionVersion: 0 } });
  return Promise.resolve(handler(evt, {}, () => {}));
}

beforeEach(() => {
  ddbMock.reset();
  s3Mock.reset();
  s3Mock.on(HeadObjectCommand).resolves({});
});

describe('POST /files (createFile)', () => {
  it('stores hashed owner id and returns a presigned upload URL', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { email: ALICE, storageUsed: 0 } });
    ddbMock.on(TransactWriteCommand).resolves({});

    const response = await run(createFile,
      event({
        body: JSON.stringify({
          fileId: FILE_ID,
          fileSize: 1234,
          encryptedMetadata: ENCRYPTED_METADATA,
          wrappedKey: WRAPPED_KEY,
        }),
      })
    );

    expect(response.statusCode).toBe(200);
    const body = jsonBody(response);
    expect(body.fileId).toBe(FILE_ID);
    expect(body.uploadUrl).toMatch(/^https:\/\//);

    const put = (ddbMock.commandCalls(TransactWriteCommand)[0].args[0].input as any).TransactItems[1].Put;
    expect(put.Item.ownerID).toBe(ownerIdForEmail(ALICE));
    expect(put.Item.ownerID).not.toContain(ALICE);
    expect(put.Item.fileName).toBeUndefined();
    expect(put.Item.encryptedMetadata).toBe(ENCRYPTED_METADATA);
    expect(put.ConditionExpression).toContain('attribute_not_exists');
  });

  it('rejects a missing token and malformed fields', async () => {
    const missingAuth = await run(createFile,
      event({ body: JSON.stringify({ fileId: FILE_ID, fileSize: 1, encryptedMetadata: 'x', wrappedKey: WRAPPED_KEY }) }, '')
    );
    expect(missingAuth.statusCode).toBe(401);

    const badId = await run(createFile,
      event({
        body: JSON.stringify({
          fileId: 'not-a-uuid',
          fileSize: 1,
          encryptedMetadata: 'x',
          wrappedKey: WRAPPED_KEY,
        }),
      })
    );
    expect(badId.statusCode).toBe(400);

    const badKey = await run(createFile,
      event({
        body: JSON.stringify({
          fileId: FILE_ID,
          fileSize: 1,
          encryptedMetadata: 'x',
          wrappedKey: 'short',
        }),
      })
    );
    expect(badKey.statusCode).toBe(400);
    expect(ddbMock.commandCalls(PutCommand)).toHaveLength(0);
  });
});

describe('POST /files/{fileId}/confirm', () => {
  it('marks an uploaded object as uploaded after checking ownership and size', async () => {
    ddbMock.on(GetCommand).resolves({
      Item: {
        fileId: FILE_ID,
        ownerID: ownerIdForEmail(ALICE),
        fileSize: 1234,
        s3CiphertextKey: 'vaults/alice/file.enc',
      },
    });
    s3Mock.on(HeadObjectCommand).resolves({ ContentLength: 1234 });
    ddbMock.on(TransactWriteCommand).resolves({});

    const response = await run(confirmUpload, event({ pathParameters: { fileId: FILE_ID } }));

    expect(response.statusCode).toBe(200);
    expect(ddbMock.commandCalls(TransactWriteCommand)).toHaveLength(1);
  });

  it('does not let another user confirm the record', async () => {
    ddbMock.on(GetCommand).resolves({
      Item: {
        fileId: FILE_ID,
        ownerID: ownerIdForEmail(ALICE),
        fileSize: 1234,
        s3CiphertextKey: 'vaults/alice/file.enc',
      },
    });

    const response = await run(confirmUpload,
      event({ pathParameters: { fileId: FILE_ID } }, bobToken)
    );

    expect(response.statusCode).toBe(403);
    expect(ddbMock.commandCalls(UpdateCommand)).toHaveLength(0);
  });

  it('rejects an object whose size differs from the record', async () => {
    ddbMock.on(GetCommand).resolves({
      Item: {
        fileId: FILE_ID,
        ownerID: ownerIdForEmail(ALICE),
        fileSize: 1234,
        s3CiphertextKey: 'vaults/alice/file.enc',
      },
    });
    s3Mock.on(HeadObjectCommand).resolves({ ContentLength: 999 });

    const response = await run(confirmUpload, event({ pathParameters: { fileId: FILE_ID } }));
    expect(response.statusCode).toBe(400);
    expect(ddbMock.commandCalls(UpdateCommand)).toHaveLength(0);
  });
});

describe('GET /files/{fileId}/download', () => {
  it('does not issue a new URL for a file reserved for deletion, including to its owner', async () => {
    ddbMock.on(GetCommand).resolves({Item: {fileId: FILE_ID, ownerID: ownerIdForEmail(ALICE), fileStatus: 'deleting', s3CiphertextKey: 'vaults/file.enc'}});
    expect((await run(getDownload, event({pathParameters: {fileId: FILE_ID}}))).statusCode).toBe(404);
    expect((await run(getDownload, event({pathParameters: {fileId: FILE_ID}}, bobToken))).statusCode).toBe(404);
    expect(ddbMock.commandCalls(GetCommand)[0].args[0].input.ConsistentRead).toBe(true);
  });
  it('returns the encrypted metadata and wrapped key, never a filename', async () => {
    ddbMock.on(GetCommand).resolves({
      Item: {
        fileId: FILE_ID,
        ownerID: ownerIdForEmail(ALICE),
        fileSize: 1234,
        s3CiphertextKey: 'vaults/alice/file.enc',
        encryptedMetadata: ENCRYPTED_METADATA,
        wrappedKey: WRAPPED_KEY,
      },
    });

    const response = await run(getDownload, event({ pathParameters: { fileId: FILE_ID } }));
    expect(response.statusCode).toBe(200);

    const body = jsonBody(response);
    expect(body.downloadUrl).toMatch(/^https:\/\//);
    expect(body.encryptedMetadata).toBe(ENCRYPTED_METADATA);
    expect(body.wrappedKey).toBe(WRAPPED_KEY);
    expect(body.fileName).toBeUndefined();
  });

  it('rejects a different owner', async () => {
    ddbMock.on(GetCommand).resolves({
      Item: {
        fileId: FILE_ID,
        ownerID: ownerIdForEmail(ALICE),
        s3CiphertextKey: 'vaults/alice/file.enc',
      },
    });

    const response = await run(getDownload,
      event({ pathParameters: { fileId: FILE_ID } }, bobToken)
    );
    expect(response.statusCode).toBe(403);
  });

  it('lets an authorized recipient retrieve only their own wrapped key', async () => {
    const recipientKey = Buffer.alloc(1128, 2).toString('base64');
    ddbMock.on(GetCommand).callsFake((() => { const responses = [{ Item: {fileId: FILE_ID, ownerID: ownerIdForEmail(ALICE), fileStatus: 'uploaded', s3CiphertextKey: 'vaults/file.enc', encryptedMetadata: ENCRYPTED_METADATA, wrappedKey: WRAPPED_KEY} }, { Item: {ownerEmail: ALICE, recipient: BOB, permission: 'view', wrappedKey: recipientKey} }]; return async () => responses.shift(); })());
    const response = await run(getDownload, event({pathParameters: {fileId: FILE_ID}}, bobToken));
    expect(response.statusCode).toBe(200);
    expect(jsonBody(response)).toMatchObject({wrappedKey: recipientKey, ownerEmail: ALICE});
    expect(ddbMock.commandCalls(GetCommand)[1].args[0].input.ConsistentRead).toBe(true);
  });

  it('denies a recipient whose access has expired or been removed', async () => {
    const file = {fileId: FILE_ID, ownerID: ownerIdForEmail(ALICE), fileStatus: 'uploaded', s3CiphertextKey: 'vaults/file.enc'};
    ddbMock.on(GetCommand).callsFake((() => { const responses = [{Item: file}, {Item: {ownerEmail: ALICE, permission: 'view', expiresAt: Date.now() - 1}}, {Item: file}, {}]; return async () => responses.shift(); })());
    expect((await run(getDownload, event({pathParameters: {fileId: FILE_ID}}, bobToken))).statusCode).toBe(403);
    expect((await run(getDownload, event({pathParameters: {fileId: FILE_ID}}, bobToken))).statusCode).toBe(403);
  });
});

describe('GET /files (listFiles)', () => {
  it('queries by the hashed owner id and returns projected records', async () => {
    ddbMock.on(QueryCommand).resolves({
      Items: [{ fileId: FILE_ID, fileSize: 1234, encryptedMetadata: ENCRYPTED_METADATA }],
    });

    const response = await run(listFiles, event());
    expect(response.statusCode).toBe(200);
    expect(jsonBody(response).files).toHaveLength(1);

    const query = ddbMock.commandCalls(QueryCommand)[0].args[0].input as any;
    expect(query.IndexName).toBe('ownerID-index');
    expect(query.ExpressionAttributeValues[':ownerID']).toBe(ownerIdForEmail(ALICE));
    expect(query.ProjectionExpression).not.toContain('s3CiphertextKey');
  });
});

describe('DELETE /files/{fileId}', () => {
  it('does not delete an object when the deletion reservation fails', async () => {
    ddbMock.on(GetCommand).resolves({Item: {fileId: FILE_ID, ownerID: ownerIdForEmail(ALICE), fileStatus: 'uploaded', s3CiphertextKey: 'vaults/file.enc'}});
    ddbMock.on(GetCommand, {TableName: process.env.USERS_TABLE}).resolves({Item: {email: ALICE, storageUsed: 1234}});
    ddbMock.on(TransactWriteCommand).rejects(Object.assign(new Error('locked'), {name: 'TransactionCanceledException'}));
    expect((await run(deleteFile, event({pathParameters: {fileId: FILE_ID}}))).statusCode).toBe(409);
    expect(s3Mock.commandCalls(DeleteObjectCommand)).toHaveLength(0);
    const reservation = ddbMock.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems!;
    expect(reservation[0].Update?.ConditionExpression).toContain('attribute_exists(email)');
  });
  it('retries an interrupted deletion without creating a second reservation', async () => {
    ddbMock.on(GetCommand).resolves({Item: {fileId: FILE_ID, ownerID: ownerIdForEmail(ALICE), fileStatus: 'deleting', s3CiphertextKey: 'vaults/file.enc'}});
    ddbMock.on(GetCommand, {TableName: process.env.USERS_TABLE}).resolves({Item: {email: ALICE, storageUsed: 1234, pendingFileDeletes: 1}});
    ddbMock.on(TransactWriteCommand).resolves({});
    s3Mock.on(DeleteObjectCommand).resolves({});
    expect((await run(deleteFile, event({pathParameters: {fileId: FILE_ID}}))).statusCode).toBe(200);
    expect(ddbMock.commandCalls(TransactWriteCommand)).toHaveLength(1);
    const finalization = ddbMock.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems!;
    expect(finalization[1].Update?.ConditionExpression).toContain('pendingFileDeletes >= :one');
  });
  it('leaves a deletion reservation for retry if S3 cleanup fails', async () => {
    ddbMock.on(GetCommand).resolves({Item: {fileId: FILE_ID, ownerID: ownerIdForEmail(ALICE), fileStatus: 'uploaded', s3CiphertextKey: 'vaults/file.enc'}});
    ddbMock.on(GetCommand, {TableName: process.env.USERS_TABLE}).resolves({Item: {email: ALICE, storageUsed: 1234}});
    ddbMock.on(TransactWriteCommand).resolves({});
    s3Mock.on(DeleteObjectCommand).rejects(new Error('storage unavailable'));
    expect((await run(deleteFile, event({pathParameters: {fileId: FILE_ID}}))).statusCode).toBe(500);
    const calls = ddbMock.commandCalls(TransactWriteCommand);
    expect(calls).toHaveLength(1);
    expect(calls[0].args[0].input.TransactItems?.[0].Update?.UpdateExpression).toContain('pendingFileDeletes');
  });
  it('treats a concurrent completed deletion as success without decrementing quota again', async () => {
    ddbMock.on(GetCommand).callsFake((() => { const responses = [{Item: {fileId: FILE_ID, ownerID: ownerIdForEmail(ALICE), fileStatus: 'deleting', s3CiphertextKey: 'vaults/file.enc'}}, {Item: {email: ALICE, storageUsed: 1234, pendingFileDeletes: 1}}, {Item: {email: ALICE}}, {Item: {fileStatus: 'deleted'}}]; return async () => responses.shift(); })());
    ddbMock.on(TransactWriteCommand).rejects(Object.assign(new Error('already finalized'), {name: 'TransactionCanceledException'}));
    s3Mock.on(DeleteObjectCommand).resolves({});
    expect((await run(deleteFile, event({pathParameters: {fileId: FILE_ID}}))).statusCode).toBe(200);
    expect(ddbMock.commandCalls(TransactWriteCommand)).toHaveLength(1);
    expect(ddbMock.commandCalls(GetCommand)[2].args[0].input.ConsistentRead).toBe(true);
  });
  it('deletes the S3 object and the DynamoDB record for the owner', async () => {
    ddbMock.on(GetCommand).resolves({
      Item: {
        fileId: FILE_ID,
        ownerID: ownerIdForEmail(ALICE),
        s3CiphertextKey: 'vaults/alice/file.enc',
      },
    });
    ddbMock.on(GetCommand, { TableName: process.env.USERS_TABLE }).resolves({ Item: { email: ALICE, storageUsed: 1234 } });
    ddbMock.on(TransactWriteCommand).resolves({});
    s3Mock.on(DeleteObjectCommand).resolves({});
    ddbMock.on(DeleteCommand).resolves({});

    const response = await run(deleteFile, event({ pathParameters: { fileId: FILE_ID } }));
    expect(response.statusCode).toBe(200);
    expect(s3Mock.commandCalls(DeleteObjectCommand)).toHaveLength(1);
    expect(ddbMock.commandCalls(TransactWriteCommand)).toHaveLength(2);
  });

  it('refuses to delete another user’s record', async () => {
    ddbMock.on(GetCommand).resolves({
      Item: {
        fileId: FILE_ID,
        ownerID: ownerIdForEmail(ALICE),
        s3CiphertextKey: 'vaults/alice/file.enc',
      },
    });

    const response = await run(deleteFile,
      event({ pathParameters: { fileId: FILE_ID } }, bobToken)
    );
    expect(response.statusCode).toBe(403);
    expect(s3Mock.commandCalls(DeleteObjectCommand)).toHaveLength(0);
    expect(ddbMock.commandCalls(DeleteCommand)).toHaveLength(0);
  });
});

describe('atomic folder upload confirmation', () => {
  const vault = {encryptedState: 'encrypted'.repeat(10), revision: 3};
  const file = {fileId: FILE_ID, ownerID: ownerIdForEmail(ALICE), uploadReservation: true, fileStatus: 'pending', fileSize: 1234, s3CiphertextKey: 'vaults/file.enc'};
  it('updates the encrypted organization and confirms the file in one transaction', async () => {
    ddbMock.on(GetCommand).resolves({Item: file});
    s3Mock.on(HeadObjectCommand).resolves({ContentLength: 1234, VersionId: 'version-1'});
    ddbMock.on(TransactWriteCommand).resolves({});
    const response = await run(confirmUpload, event({pathParameters: {fileId: FILE_ID}, body: JSON.stringify({vault})}));
    expect(response.statusCode).toBe(200);
    expect(jsonBody(response).revision).toBe(4);
    const tx = ddbMock.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems!;
    expect(tx[0].Update?.ExpressionAttributeValues?.[':revision']).toBe(3);
    expect(tx[0].Update?.ExpressionAttributeValues?.[':state']).toBe(vault.encryptedState);
    expect(tx[1].Update?.ConditionExpression).toContain('fileStatus = :pending');
    expect(tx[0].Update?.UpdateExpression).toContain('pendingFileUploads = pendingFileUploads - :one');
    expect(tx[1].Update?.UpdateExpression).toContain('REMOVE uploadReservation');
    expect(tx[1].Update?.ExpressionAttributeValues?.[':version']).toBe('version-1');
  });
  it('does not confirm a new upload when object versioning is unavailable', async () => {
    ddbMock.on(GetCommand).resolves({Item: file});
    s3Mock.on(HeadObjectCommand).resolves({ContentLength: 1234});
    const response = await run(confirmUpload, event({pathParameters: {fileId: FILE_ID}, body: JSON.stringify({vault})}));
    expect(response.statusCode).toBe(503);
    expect(ddbMock.commandCalls(TransactWriteCommand)).toHaveLength(0);
  });
  it('fails without a second write when another device changed organization', async () => {
    ddbMock.on(GetCommand).resolves({Item: file});
    s3Mock.on(HeadObjectCommand).resolves({ContentLength: 1234, VersionId: 'version-1'});
    ddbMock.on(TransactWriteCommand).rejects(Object.assign(new Error('conflict'), {name: 'TransactionCanceledException'}));
    const response = await run(confirmUpload, event({pathParameters: {fileId: FILE_ID}, body: JSON.stringify({vault})}));
    expect(response.statusCode).toBe(409);
    expect(ddbMock.commandCalls(TransactWriteCommand)).toHaveLength(1);
  });
});
