import { createHash } from 'crypto';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { handler as grant } from '../lambdas/folder-file-access';
import { handler as download } from '../lambdas/get-download-url';
import { ownerIdForEmail, signJwt } from '../lambdas/auth-utils';
const db = mockClient(DynamoDBDocumentClient);
const owner = 'owner@example.com', recipient = 'recipient@example.com';
const folderId = 'c83774ac-3b55-4a14-98ab-94bde45a21c0', fileId = 'fc2ac78a-621f-4e27-aaf9-5e1b5b3e4935';
const ownerToken = signJwt({email: owner}, process.env.JWT_SECRET!);
const recipientToken = signJwt({email: recipient}, process.env.JWT_SECRET!);
const file = {ownerID: ownerIdForEmail(owner), fileStatus: 'uploaded', s3CiphertextKey: 'ciphertext'};
const wrappedKey = Buffer.alloc(1128, 3).toString('base64');
const share = {ownerEmail: owner, wrappedKey: 'folder-envelope', vaultRevision: 3};
const invoke = (fn: any, event: any) => { db.on(GetCommand, {ProjectionExpression:'deletionState, accountId'}).resolves({Item:{}}); db.on(GetCommand, { ProjectionExpression: 'sessionVersion, deletionState, accountId' }).resolves({ Item: { sessionVersion: 0 } }); return fn(event, {} as any, () => {}); };
const grantEvent = (method: string, token = ownerToken) => ({httpMethod: method, pathParameters: {folderId, fileId}, headers: {Authorization: `Bearer ${token}`}, body: JSON.stringify({email: recipient, wrappedKey, recipientPublicKey: 'recipient-key', folderWrappedKey: share.wrappedKey})});
const downloadEvent = () => ({httpMethod: 'GET', pathParameters: {fileId}, queryStringParameters: {folderId}, headers: {Authorization: `Bearer ${recipientToken}`}});
beforeEach(() => {db.reset(); process.env.FOLDER_SHARES_TABLE = 'folder-shares'; process.env.FOLDER_FILE_KEYS_TABLE = 'folder-file-keys'; process.env.SHARES_TABLE = 'shares'});
it('checks owner, folder share and recipient key in the write transaction', async () => {
  db.on(GetCommand).callsFake((() => { const responses = [{Item: file}, {Item: share}, {Item: {kyberPublicKey: 'recipient-key'}}]; return async () => responses.shift(); })());
  db.on(TransactWriteCommand).resolves({});
  expect((await invoke(grant, grantEvent('POST'))).statusCode).toBe(200);
  const transaction = db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems!;
  expect(transaction).toHaveLength(5);
  expect(transaction[0].ConditionCheck?.ConditionExpression).toContain('attribute_exists(email)');
  expect(transaction[4].Put?.Item?.shareKeyDigest).toBe(createHash('sha256').update(share.wrappedKey).digest('hex'));
});
it('does not let a non-owner grant a file key', async () => {
  db.on(GetCommand).resolves({Item: file});
  const strangerToken = signJwt({email: 'stranger@example.com'}, process.env.JWT_SECRET!);
  expect((await invoke(grant, grantEvent('POST', strangerToken))).statusCode).toBe(404);
  expect(db.commandCalls(TransactWriteCommand)).toHaveLength(0);
});
it('does not attach a file key to a folder grant that has since changed', async () => {
  db.on(GetCommand).callsFake((() => { const responses = [{Item: file}, {Item: {...share, wrappedKey: 'replacement'}}]; return async () => responses.shift(); })());
  expect((await invoke(grant, grantEvent('POST'))).statusCode).toBe(409);
  expect(db.commandCalls(TransactWriteCommand)).toHaveLength(0);
});
it('allows a recipient with current folder access to receive its file key', async () => {
  db.on(GetCommand).callsFake((() => { const responses = [{Item: file}, {}, {Item: share}, {Item: {wrappedKey, shareKeyDigest: createHash('sha256').update(share.wrappedKey).digest('hex')}}, {Item: {vaultRevision: 3}}]; return async () => responses.shift(); })());
  const result = await invoke(download, downloadEvent());
  expect(result.statusCode).toBe(200);
  expect(JSON.parse(result.body).wrappedKey).toBe(wrappedKey);
});
it('denies access when the owner has saved newer folder organization', async () => {
  db.on(GetCommand).callsFake((() => { const responses = [{Item: file}, {}, {Item: share}, {Item: {wrappedKey, shareKeyDigest: createHash('sha256').update(share.wrappedKey).digest('hex')}}, {Item: {vaultRevision: 4}}]; return async () => responses.shift(); })());
  expect((await invoke(download, downloadEvent())).statusCode).toBe(403);
});
it('rejects a revoked or regranted folder even when an old file key remains', async () => {
  db.on(GetCommand).callsFake((() => { const responses = [{Item: file}, {}, {}, {Item: {wrappedKey, shareKeyDigest: 'old'}}]; return async () => responses.shift(); })());
  expect((await invoke(download, downloadEvent())).statusCode).toBe(403);
  db.reset();
  db.on(GetCommand).callsFake((() => { const responses = [{Item: file}, {}, {Item: share}, {Item: {wrappedKey, shareKeyDigest: 'old'}}]; return async () => responses.shift(); })());
  expect((await invoke(download, downloadEvent())).statusCode).toBe(403);
});
