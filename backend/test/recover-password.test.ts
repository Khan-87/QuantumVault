import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import * as bcrypt from 'bcryptjs';
import { passwordRecoveryDigest, passwordRecoveryKey } from '../lambdas/verification-utils';
import { handler } from '../lambdas/recover-password';
const db = mockClient(DynamoDBDocumentClient);
const email = 'person@example.com', code = '12345678', verifier = 'a'.repeat(64);
const backup = { version: 1, ciphertext: Buffer.alloc(2416).toString('base64'), nonce: Buffer.alloc(12).toString('base64') };
const payload = { email, code, recoveryVerifier: verifier, action: 'reset', authHash: 'b'.repeat(64), salt: 'c'.repeat(32), encryptedPrivateKey: backup.ciphertext, privateKeyNonce: backup.nonce, argon2Params: { t: 1, m: 8192, p: 1, dkLen: 32 } };
const call = (body: object) => (handler as any)({ body: JSON.stringify(body) }, {}, () => {});
beforeEach(async () => { db.reset(); db.on(UpdateCommand).resolves({ Attributes: { codeHash: passwordRecoveryDigest(email, code, process.env.JWT_SECRET!) } }); db.on(GetCommand).resolves({ Item: { passwordHash: 'old-hash', recoveryVerifierHash: await bcrypt.hash(verifier, 4), recoveryBackup: backup, kyberPublicKey: 'key' } }); db.on(TransactWriteCommand).resolves({}); });
test('requires both the email code and recovery verifier', async () => {
  expect((await call({ ...payload, code: '00000000' })).statusCode).toBe(400);
  expect((await call({ ...payload, recoveryVerifier: 'f'.repeat(64) })).statusCode).toBe(400);
  expect(db.commandCalls(TransactWriteCommand)).toHaveLength(0);
});
test('returns encrypted backup and atomically consumes the challenge on reset', async () => {
  const unlocked = await call({ ...payload, action: 'unlock' });
  expect(JSON.parse(unlocked.body).backup).toEqual(backup);
  expect((await call(payload)).statusCode).toBe(200);
  const actions = db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems!;
  expect(actions[0].Delete?.Key?.id).toBe(passwordRecoveryKey(email));
  expect(actions[0].Delete?.ConditionExpression).toContain('expiresAt > :now');
  expect(actions[1].Update?.UpdateExpression).toContain('ADD sessionVersion :one');
  expect(actions[1].Update?.ExpressionAttributeValues?.[':one']).toBe(1);
  expect(actions[1].Update?.ConditionExpression).toContain('passwordHash = :previous');
});
test('rejects exhausted codes and replay', async () => {
  db.on(UpdateCommand).rejects(Object.assign(new Error(), { name: 'ConditionalCheckFailedException' }));
  expect((await call(payload)).statusCode).toBe(400);
  db.on(UpdateCommand).resolves({ Attributes: { codeHash: passwordRecoveryDigest(email, code, process.env.JWT_SECRET!) } });
  db.on(TransactWriteCommand).rejects(Object.assign(new Error(), { name: 'TransactionCanceledException' }));
  expect((await call(payload)).statusCode).toBe(400);
});
