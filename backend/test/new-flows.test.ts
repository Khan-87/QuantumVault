import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand, ScanCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import * as bcrypt from 'bcryptjs';
import { signJwt, ownerIdForEmail } from '../lambdas/auth-utils';
import { handler as changePassword } from '../lambdas/change-password';
import { handler as vaultState } from '../lambdas/vault-state';
import { handler as register } from '../lambdas/register';
import { handler as updateMetadata } from '../lambdas/update-metadata';
import { initializeUsage } from '../lambdas/storage-quota';
import { codeDigest, passwordChangeDigest } from '../lambdas/verification-utils';
const db = mockClient(DynamoDBDocumentClient);
const email = 'alice@example.com';
const token = signJwt({ email }, process.env.JWT_SECRET!);
const event = (method: string, body?: any) => ({ httpMethod: method, headers: { Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) }) as any;
const call = (handler: any, evt: any) => { db.on(GetCommand, { ProjectionExpression: 'sessionVersion, deletionState, accountId' }).resolves({ Item: { sessionVersion: 0 } }); return handler(evt, {}, () => {}); };
beforeEach(() => db.reset());
describe('password backup changes', () => {
  const current = 'a'.repeat(64), next = 'b'.repeat(64);
  const data = { currentAuthHash: current, authHash: next, salt: 'a'.repeat(32), encryptedPrivateKey: Buffer.alloc(2416).toString('base64'), privateKeyNonce: Buffer.alloc(12).toString('base64'), argon2Params: { t: 3, m: 65536, p: 1, dkLen: 32 }, verificationCode: '12345678' };
  it('updates authentication and encrypted backup together after verifying the old password', async () => {
    const oldHash = await bcrypt.hash(current, 4);
    db.on(GetCommand).resolves({ Item: { passwordHash: oldHash } }); db.on(UpdateCommand).resolves({Attributes: {codeHash: passwordChangeDigest(email, data.verificationCode, process.env.JWT_SECRET!, token)}}); db.on(TransactWriteCommand).resolves({});
    const response = await call(changePassword, event('POST', data));
    expect(response.statusCode).toBe(200);
    const input = db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems![1].Update!;
    expect(input.ConditionExpression).toContain('passwordHash = :previous');
    expect(input.ExpressionAttributeValues?.[':backup']).toBe(data.encryptedPrivateKey);
    expect(await bcrypt.compare(next, input.ExpressionAttributeValues?.[':hash'] as string)).toBe(true);
  });
  it('rejects an incorrect old password without updating the account', async () => {
    db.on(GetCommand).resolves({ Item: { passwordHash: await bcrypt.hash('different', 4) } });
    expect((await call(changePassword, event('POST', data))).statusCode).toBe(401);
    expect(db.commandCalls(UpdateCommand)).toHaveLength(0);
  });
});
describe('encrypted organization', () => {
  it('rejects a conflicting change from another device', async () => {
    db.on(TransactWriteCommand).rejects(Object.assign(new Error('conflict'), { name: 'TransactionCanceledException', CancellationReasons:[{Code:'ConditionalCheckFailed'}] }));
    db.on(GetCommand).resolves({});
    const result = await call(vaultState, event('PUT', { encryptedState: 'x'.repeat(100), revision: 1 }));
    expect(result.statusCode).toBe(409);
    expect(db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems![0].Update!.ConditionExpression).toContain('vaultRevision = :revision');
  });
});
describe('account registration', () => {
  it('does not overwrite an account created concurrently', async () => {
    db.on(GetCommand).resolves({});
    db.on(UpdateCommand).resolves({Attributes: {codeHash: codeDigest(email, '12345678', process.env.JWT_SECRET!)}});
    db.on(TransactWriteCommand).rejects(Object.assign(new Error('conflict'), { name: 'TransactionCanceledException' }));
    const result = await call(register, event('POST', { email, verificationCode: '12345678', authHash: 'a'.repeat(64), salt: 'a'.repeat(32), kyberPublicKey: Buffer.alloc(1184).toString('base64'), encryptedPrivateKey: Buffer.alloc(2416).toString('base64'), privateKeyNonce: Buffer.alloc(12).toString('base64') }));
    expect(result.statusCode).toBe(409);
    expect(db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems?.[1].Put?.ConditionExpression).toContain('attribute_not_exists');
  });
});
describe('quota migration', () => {
  it('uses strongly consistent table scans and includes every page', async () => {
    db.on(GetCommand).resolves({ Item: { email } });
    db.on(ScanCommand).resolvesOnce({ Items: [{ fileSize: 10 }], LastEvaluatedKey: { fileId: 'one' } }).resolvesOnce({ Items: [{ fileSize: 20 }] });
    db.on(UpdateCommand).resolves({});
    await initializeUsage(DynamoDBDocumentClient.from(new DynamoDBClient({})), email, ownerIdForEmail(email));
    expect(db.commandCalls(ScanCommand)).toHaveLength(2);
    expect(db.commandCalls(ScanCommand)[0].args[0].input.ConsistentRead).toBe(true);
    expect(db.commandCalls(UpdateCommand)[0].args[0].input.ExpressionAttributeValues?.[':used']).toBe(30);
  });
});

describe('encrypted filename update', () => {
  it('only replaces metadata when ownership and the previous version match', async () => {
    db.on(GetCommand).resolves({Item: {ownerID: ownerIdForEmail(email), fileStatus: 'uploaded'}});
    db.on(UpdateCommand).resolves({});
    const evt = { ...event('POST', { encryptedMetadata: 'x'.repeat(100), previousMetadata: 'old-ciphertext' }), pathParameters: { fileId: 'file-1' } };
    expect((await call(updateMetadata, evt)).statusCode).toBe(200);
    const input = db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems![0].Update!;
    expect(input.ConditionExpression).toContain('ownerID = :owner');
    expect(input.ExpressionAttributeValues?.[':owner']).toBe(ownerIdForEmail(email));
    expect(input.ExpressionAttributeValues?.[':previous']).toBe('old-ciphertext');
  });
});
