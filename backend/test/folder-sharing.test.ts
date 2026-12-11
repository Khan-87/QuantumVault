import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { handler } from '../lambdas/folder-sharing';
import { ownerIdForEmail, signJwt } from '../lambdas/auth-utils';
const db = mockClient(DynamoDBDocumentClient);
const folderId = 'c83774ac-3b55-4a14-98ab-94bde45a21c0';
const owner = 'owner@example.com';
const recipient = 'recipient@example.com';
const token = signJwt({ email: owner }, process.env.JWT_SECRET!);
const event = (method: string, body?: object, useToken = token) => ({resource: '/folder-shares/{folderId}', httpMethod: method, pathParameters: {folderId}, headers: {Authorization: `Bearer ${useToken}`}, body: body && JSON.stringify(body)} as any);
const invoke = (e: any) => { db.on(GetCommand, { ProjectionExpression: 'sessionVersion, deletionState, accountId' }).resolves({ Item: { sessionVersion: 0 } }); return handler(e, {} as any, () => {}); };
const payload = {email: recipient, vaultRevision: 3, recipientPublicKey: 'key', wrappedKey: Buffer.alloc(1128).toString('base64'), manifest: {version: 1, nonce: Buffer.alloc(12).toString('base64'), ciphertext: Buffer.alloc(20).toString('base64')}};
beforeEach(() => {db.reset(); process.env.FOLDER_SHARES_TABLE = 'folder-shares'});
it('writes encrypted data only under the signed-in owner namespace', async () => {
  db.on(GetCommand).resolves({Item: {kyberPublicKey: 'key'}}); db.on(TransactWriteCommand).resolves({});
  expect((await invoke(event('POST', payload)))?.statusCode).toBe(200);
  const writes = db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems!;
  expect(writes[0].ConditionCheck?.ExpressionAttributeValues?.[':revision']).toBe(3);
  expect(writes[2].Put?.ConditionExpression).toBe('attribute_not_exists(shareId)');
  expect(writes[2].Put?.Item).toMatchObject({shareId: `${ownerIdForEmail(owner)}:${folderId}`, recipient, ownerEmail: owner, manifest: payload.manifest, vaultRevision: 3});
});
it('cannot recreate access revoked after synchronization started', async () => {
  db.on(GetCommand).resolves({Item: {kyberPublicKey: 'key'}});
  const conflict = Object.assign(new Error('conditional failure'), {name: 'TransactionCanceledException'});
  db.on(TransactWriteCommand).rejects(conflict);
  const result = await invoke(event('POST', {...payload, previousWrappedKey: 'old-key'}));
  expect(result?.statusCode).toBe(409);
  const put = db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems![2].Put!;
  expect(put.ConditionExpression).toBe('wrappedKey = :previous AND attribute_not_exists(permissionVersion)');
  expect(put.ExpressionAttributeValues?.[':previous']).toBe('old-key');
});
it('records a versioned permission in the same transaction as the share', async () => {
  db.on(GetCommand).resolves({Item: {kyberPublicKey: 'key'}}); db.on(TransactWriteCommand).resolves({});
  expect((await invoke(event('POST', {...payload, permission: 'view_download', permissionVersion: 2})))?.statusCode).toBe(200);
  expect(db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems![2].Put?.Item).toMatchObject({permission: 'view_download', permissionVersion: 2});
});
it('rejects a stale recipient key and malformed envelopes', async () => {
  db.on(GetCommand).resolves({Item: {kyberPublicKey: 'changed'}});
  expect((await invoke(event('POST', payload)))?.statusCode).toBe(409);
  expect((await invoke(event('POST', {...payload, wrappedKey: 'bad'})))?.statusCode).toBe(400);
  expect(db.commandCalls(TransactWriteCommand)).toHaveLength(0);
});
it('cannot delete another owner’s share by using their folder ID', async () => {
  db.on(TransactWriteCommand).resolves({});
  const other = signJwt({email: 'other@example.com'}, process.env.JWT_SECRET!);
  expect((await invoke(event('DELETE', {email: recipient}, other)))?.statusCode).toBe(200);
  const writes = db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems!;
  expect(writes[1].Delete?.Key).toEqual({shareId: `${ownerIdForEmail('other@example.com')}:${folderId}`, recipient});
  expect(writes[0].ConditionCheck?.ConditionExpression).toContain('attribute_exists(email)');
});
it('does not return shares revoked after an eventually consistent index read', async () => {
  db.on(QueryCommand).resolves({Items: [{shareId: `${ownerIdForEmail(owner)}:${folderId}`}]}); db.on(GetCommand).resolves({});
  const e = {resource: '/folder-shares/received', httpMethod: 'GET', headers: {Authorization: `Bearer ${signJwt({email: recipient}, process.env.JWT_SECRET!)}`}};
  const response = await invoke(e);
  expect(JSON.parse(response!.body).shares).toEqual([]);
  expect(db.commandCalls(GetCommand)[0].args[0].input.ConsistentRead).toBe(true);
});
it('hides an out-of-date manifest after the owner changes folder organization', async () => {
  db.on(QueryCommand).resolves({Items: [{shareId: `${ownerIdForEmail(owner)}:${folderId}`}]});
  db.on(GetCommand).callsFake((() => { const responses = [{Item: {...payload, ownerEmail: owner}}, {Item: {vaultRevision: 4}}]; return async () => responses.shift(); })());
  const e = {resource: '/folder-shares/received', httpMethod: 'GET', headers: {Authorization: `Bearer ${signJwt({email: recipient}, process.env.JWT_SECRET!)}`}};
  expect(JSON.parse((await invoke(e))!.body).shares).toEqual([]);
});
it('refuses to create an editable folder share', async () => {
  db.on(GetCommand).resolves({Item: {kyberPublicKey: 'key'}});
  const result = await invoke(event('POST', {...payload, permission: 'edit_download', permissionVersion: 2}));
  expect(result?.statusCode).toBe(400);
  expect(db.commandCalls(TransactWriteCommand)).toHaveLength(0);
});
