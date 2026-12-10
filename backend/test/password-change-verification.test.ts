import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import * as bcrypt from 'bcryptjs';
import { signJwt } from '../lambdas/auth-utils';
import { passwordChangeDigest, passwordChangeKey } from '../lambdas/verification-utils';
import { handler } from '../lambdas/change-password';
const db = mockClient(DynamoDBDocumentClient);
const email = 'person@example.com', code = '12345678';
const currentAuthHash = 'a'.repeat(64), authHash = 'b'.repeat(64);
const token = signJwt({email}, process.env.JWT_SECRET!);
const payload = {currentAuthHash, authHash, salt: 'c'.repeat(32), encryptedPrivateKey: Buffer.alloc(2416).toString('base64'), privateKeyNonce: Buffer.alloc(12).toString('base64'), argon2Params: {t: 1, m: 8192, p: 1, dkLen: 32}, verificationCode: code};
const invoke = (body: object, bearer = token) => (handler as any)({headers: {Authorization: `Bearer ${bearer}`}, body: JSON.stringify(body)}, {}, () => {});
const condition = Object.assign(new Error('condition failed'), {name: 'ConditionalCheckFailedException'});
beforeEach(async () => { db.reset(); db.on(GetCommand).resolves({Item: {passwordHash: await bcrypt.hash(currentAuthHash, 4)}}); db.on(UpdateCommand).resolves({Attributes: {codeHash: passwordChangeDigest(email, code, process.env.JWT_SECRET!, token)}}); db.on(TransactWriteCommand).resolves({}); });
test('requires a valid code and consumes it atomically with the key backup update', async () => {
  expect((await invoke({...payload, verificationCode: undefined})).statusCode).toBe(400);
  expect(db.commandCalls(TransactWriteCommand)).toHaveLength(0);
  expect((await invoke(payload)).statusCode).toBe(200);
  const actions = db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems!;
  expect(actions[0].Delete?.Key?.id).toBe(passwordChangeKey(email));
  expect(actions[0].Delete?.ConditionExpression).toContain('expiresAt > :now');
  expect(actions[1].Update?.ConditionExpression).toContain('passwordHash = :previous');
});
test('rejects wrong, expired, exhausted and session-mismatched codes', async () => {
  expect((await invoke({...payload, verificationCode: '99999999'})).statusCode).toBe(400);
  const otherToken = signJwt({email, nonce: 'another session'}, process.env.JWT_SECRET!);
  expect((await invoke(payload, otherToken)).statusCode).toBe(400);
  db.on(UpdateCommand).rejects(condition);
  expect((await invoke(payload)).statusCode).toBe(400);
  expect(db.commandCalls(TransactWriteCommand)).toHaveLength(0);
});
test('does not change credentials after an incorrect current password or replay', async () => {
  expect((await invoke({...payload, currentAuthHash: 'f'.repeat(64)})).statusCode).toBe(401);
  expect(db.commandCalls(TransactWriteCommand)).toHaveLength(0);
  db.on(TransactWriteCommand).rejects(Object.assign(new Error('consumed'), {name: 'TransactionCanceledException'}));
  expect((await invoke(payload)).statusCode).toBe(409);
});
test('logs the failure stage and error type without logging account secrets', async () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    db.on(TransactWriteCommand).rejects(Object.assign(new Error('sensitive details'), {name: 'AccessDeniedException'}));
    expect((await invoke(payload)).statusCode).toBe(500);
    expect(log).toHaveBeenCalledWith('Password change failed', {stage: 'update-account', errorName: 'AccessDeniedException'});
    expect(JSON.stringify(log.mock.calls)).not.toContain(code);
    expect(JSON.stringify(log.mock.calls)).not.toContain('sensitive details');
  } finally { log.mockRestore(); }
});
