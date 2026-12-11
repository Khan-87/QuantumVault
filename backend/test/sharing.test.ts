import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, GetCommand, PutCommand, DeleteCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { handler } from '../lambdas/sharing';
import { ownerIdForEmail, signJwt } from '../lambdas/auth-utils';
const db = mockClient(DynamoDBDocumentClient);
const owner = 'owner@example.com';
const recipient = 'recipient@example.com';
const token = signJwt({ email: owner }, process.env.JWT_SECRET!);
const call = (method: string, body?: object, tokenOverride = token) => { db.on(GetCommand, { ProjectionExpression: 'sessionVersion, deletionState, accountId' }).resolves({ Item: { sessionVersion: 0 } }); return handler({ resource: '/files/{fileId}/shares', httpMethod: method, pathParameters: { fileId: 'file-1' }, headers: { Authorization: `Bearer ${tokenOverride}` }, body: body && JSON.stringify(body) } as any, {} as any, () => {}); };
beforeEach(() => { db.reset(); process.env.SHARES_TABLE = 'shares'; });
it('only lets the owner share a file with a current recipient key', async () => {
  db.on(GetCommand).callsFake((() => { const responses = [{ Item: { ownerID: ownerIdForEmail(owner), fileStatus: 'uploaded' } }, { Item: { kyberPublicKey: 'key' } }]; return async () => responses.shift(); })());
  db.on(TransactWriteCommand).resolves({});
  const result = await call('POST', { email: recipient, permission: 'view', recipientPublicKey: 'key', wrappedKey: Buffer.alloc(1128).toString('base64') });
  expect(result?.statusCode).toBe(200);
  expect(db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems![0].Put!.Item).toMatchObject({ fileId: 'file-1', recipient, ownerEmail: owner, permission: 'view' });
});
it('stores versioned permissions without changing the meaning of older shares', async () => {
  db.on(GetCommand).callsFake((() => { const responses = [{Item: {ownerID: ownerIdForEmail(owner), fileStatus: 'uploaded'}}, {Item: {kyberPublicKey: 'key'}}]; return async () => responses.shift(); })());
  db.on(TransactWriteCommand).resolves({});
  const result = await call('POST', {email: recipient, permission: 'view_download', permissionVersion: 2, recipientPublicKey: 'key', wrappedKey: Buffer.alloc(1128).toString('base64')});
  expect(result?.statusCode).toBe(200);
  expect(db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems![0].Put!.Item).toMatchObject({permission: 'view_download', permissionVersion: 2});
});
it('does not let an older client replace a newer restricted permission', async () => {
  db.on(GetCommand).callsFake((() => { const responses = [{Item: {ownerID: ownerIdForEmail(owner), fileStatus: 'uploaded'}}, {Item: {kyberPublicKey: 'key'}}]; return async () => responses.shift(); })());
  db.on(TransactWriteCommand).rejects(Object.assign(new Error('conditional failure'), {name: 'TransactionCanceledException', CancellationReasons:[{Code:'ConditionalCheckFailed'}]}));
  const result = await call('POST', {email: recipient, permission: 'view', recipientPublicKey: 'key', wrappedKey: Buffer.alloc(1128).toString('base64')});
  expect(result?.statusCode).toBe(409);
  expect(db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems![0].Put!.ConditionExpression).toBe('attribute_not_exists(permissionVersion)');
});
it('rejects a share if the recipient public key changed', async () => {
  db.on(GetCommand).callsFake((() => { const responses = [{ Item: { ownerID: ownerIdForEmail(owner), fileStatus: 'uploaded' } }, { Item: { kyberPublicKey: 'new-key' } }]; return async () => responses.shift(); })());
  const result = await call('POST', { email: recipient, permission: 'view', recipientPublicKey: 'old-key', wrappedKey: Buffer.alloc(1128).toString('base64') });
  expect(result?.statusCode).toBe(409);
  expect(db.commandCalls(PutCommand)).toHaveLength(0);
});
it('does not allow another user to grant or revoke access', async () => {
  db.on(GetCommand).resolves({ Item: { ownerID: ownerIdForEmail(owner), fileStatus: 'uploaded' } });
  const other = signJwt({ email: recipient }, process.env.JWT_SECRET!);
  expect((await call('DELETE', { email: owner }, other))?.statusCode).toBe(404);
  expect(db.commandCalls(DeleteCommand)).toHaveLength(0);
});
it('allows the owner to revoke a recipient', async () => {
  db.on(GetCommand).resolves({ Item: { ownerID: ownerIdForEmail(owner), fileStatus: 'uploaded' } }); db.on(TransactWriteCommand).resolves({});
  expect((await call('DELETE', { email: recipient }))?.statusCode).toBe(200);
  expect(db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems![0].Delete!.Key).toEqual({ fileId: 'file-1', recipient });
});
it('does not expose a revoked share from a stale recipient index', async () => {
  db.on(QueryCommand).resolves({Items: [{fileId: 'file-1', recipient, ownerEmail: owner, wrappedKey: 'old-key'}]});
  db.on(GetCommand).resolves({});
  const recipientToken = signJwt({email: recipient}, process.env.JWT_SECRET!);
  db.on(GetCommand, { ProjectionExpression: 'sessionVersion, deletionState, accountId' }).resolves({ Item: { sessionVersion: 0 } });
  const result = await handler({resource: '/shares/received', httpMethod: 'GET', headers: {Authorization: `Bearer ${recipientToken}`}} as any, {} as any, () => {});
  expect(result?.statusCode).toBe(200);
  expect(JSON.parse(result!.body).shares).toEqual([]);
  expect(db.commandCalls(GetCommand)[0].args[0].input.ConsistentRead).toBe(true);
});
it('refuses to create an edit permission', async () => {
  db.on(GetCommand).callsFake((() => { const responses = [{Item: {ownerID: ownerIdForEmail(owner), fileStatus: 'uploaded'}}, {Item: {kyberPublicKey: 'key'}}]; return async () => responses.shift(); })());
  const result = await call('POST', {email: recipient, permission: 'edit_download', permissionVersion: 2, recipientPublicKey: 'key', wrappedKey: Buffer.alloc(1128).toString('base64')});
  expect(result?.statusCode).toBe(400);
  expect(db.commandCalls(PutCommand)).toHaveLength(0);
});
