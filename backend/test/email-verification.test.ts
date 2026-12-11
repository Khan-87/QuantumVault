import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { SSMClient, GetParameterCommand } from '@aws-sdk/client-ssm';
import nodemailer from 'nodemailer';
jest.mock('nodemailer', () => ({ __esModule: true, default: {createTransport: jest.fn()} }));
const sendMail = jest.fn();
import { handler as requestCode } from '../lambdas/request-verification';
import { handler as register } from '../lambdas/register';
import { codeDigest, passwordChangeDigest, passwordChangeKey, passwordRecoveryKey, passwordRecoveryDigest } from '../lambdas/verification-utils';
import { signJwt, verifyJwt } from '../lambdas/auth-utils';
import * as bcrypt from 'bcryptjs';
const db = mockClient(DynamoDBDocumentClient), ssm = mockClient(SSMClient);
const email = 'person@example.com', code = '12345678';
const event = (body: object) => ({body: JSON.stringify(body), headers: {}, requestContext: {identity: {sourceIp: '192.0.2.1'}}} as any);
const invoke = (handler: any, body: object) => handler(event(body), {}, () => {});
const registration = {email, verificationCode: code, authHash: 'a'.repeat(64), salt: 'b'.repeat(32), kyberPublicKey: Buffer.alloc(1184).toString('base64'), encryptedPrivateKey: Buffer.alloc(2416).toString('base64'), privateKeyNonce: Buffer.alloc(12).toString('base64')};
const conditionalError = Object.assign(new Error('conditional failure'), {name: 'ConditionalCheckFailedException'});
beforeEach(() => {db.reset(); ssm.reset(); sendMail.mockReset().mockResolvedValue({}); (nodemailer.createTransport as jest.Mock).mockReturnValue({sendMail}); db.on(GetCommand).resolves({}); db.on(UpdateCommand).resolves({}); ssm.on(GetParameterCommand).resolves({Parameter: {Value: 'test-app-password'}});});
test('sends an eight-digit code and stores only its keyed digest', async () => {
  expect((await invoke(requestCode, {email: ' Person@example.com '})).statusCode).toBe(200);
  const message = sendMail.mock.calls[0][0];
  expect(message.subject).toBe('Quantum Vault Verfication Code');
  const text = message.text;
  expect(text).toContain('The code expires after 10 minutes.');
  const sentCode = text.match(/\b\d{8}\b/)?.[0];
  expect(sentCode).toBeDefined();
  const challenge = db.commandCalls(UpdateCommand)[1].args[0].input;
  expect(challenge.ExpressionAttributeValues?.[':hash']).toBe(codeDigest(email, sentCode!, process.env.JWT_SECRET!));
  expect(JSON.stringify(challenge)).not.toContain(sentCode);
  expect(challenge.ConditionExpression).toContain('resendAt <= :now');
});
test('does not send to an already registered address', async () => {
  db.on(GetCommand).resolves({Item: {email}});
  const response = await invoke(requestCode, {email: ' Person@example.com '});
  expect(response.statusCode).toBe(409);
  expect(JSON.parse(response.body).error).toBe('Email already exists.');
  expect(sendMail).not.toHaveBeenCalled();
});
test('enforces resend and IP limits', async () => {
  db.on(UpdateCommand).resolvesOnce({}).rejectsOnce(conditionalError);
  expect((await invoke(requestCode, {email})).statusCode).toBe(429);
  expect(sendMail).not.toHaveBeenCalled();
  db.reset(); db.on(UpdateCommand).rejects(conditionalError);
  expect((await invoke(requestCode, {email})).statusCode).toBe(429);
});
test('fails visibly when the email service fails', async () => {
  sendMail.mockRejectedValue(new Error('SMTP unavailable'));
  expect((await invoke(requestCode, {email})).statusCode).toBe(503);
});
test('rejects missing, wrong, expired or exhausted codes without creating an account', async () => {
  expect((await invoke(register, {...registration, verificationCode: undefined})).statusCode).toBe(400);
  db.on(UpdateCommand).resolves({Attributes: {codeHash: 'wrong'}});
  expect((await invoke(register, registration)).statusCode).toBe(400);
  expect(db.commandCalls(TransactWriteCommand)).toHaveLength(0);
  db.on(UpdateCommand).rejects(conditionalError);
  expect((await invoke(register, registration)).statusCode).toBe(400);
  const input = db.commandCalls(UpdateCommand).at(-1)!.args[0].input;
  expect(input.ConditionExpression).toContain('expiresAt > :now');
  expect(input.ConditionExpression).toContain('attempts < :limit');
});
test('consumes the code atomically with account creation and prevents replay', async () => {
  db.on(UpdateCommand).resolves({Attributes: {codeHash: codeDigest(email, code, process.env.JWT_SECRET!)}});
  db.on(TransactWriteCommand).resolvesOnce({}).rejectsOnce(Object.assign(new Error('already used'), {name: 'TransactionCanceledException'}));
  expect((await invoke(register, registration)).statusCode).toBe(200);
  const actions = db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems!;
  expect(actions[0].Delete?.ConditionExpression).toContain('codeHash = :hash');
  expect(actions[0].Delete?.ConditionExpression).toContain('expiresAt > :now');
  expect(actions[1].Put?.ConditionExpression).toContain('attribute_not_exists');
  expect(actions[1].Put?.Item?.emailVerified).toBe(true);
  expect((await invoke(register, registration)).statusCode).toBe(409);
});

test('password change sends a session-bound code only after checking the current password', async () => {
  const token = signJwt({email}, process.env.JWT_SECRET!);
  const authHash = 'a'.repeat(64);
  db.on(GetCommand).resolves({Item: {email, passwordHash: await bcrypt.hash(authHash, 4)}});
  const request = (hash: string) => (requestCode as any)({body: JSON.stringify({purpose: 'change-password', currentAuthHash: hash, email: 'attacker@example.com'}), headers: {authorization: `Bearer ${token}`}, requestContext: {identity: {sourceIp: '192.0.2.1'}}}, {}, () => {});
  expect((await request('b'.repeat(64))).statusCode).toBe(401);
  expect(sendMail).not.toHaveBeenCalled();
  expect((await request(authHash)).statusCode).toBe(200);
  const sent = sendMail.mock.calls[0][0];
  expect(sent.to).toBe(email);
  const sentCode = sent.text.match(/\b\d{8}\b/)[0];
  const challenge = db.commandCalls(UpdateCommand).at(-1)!.args[0].input;
  expect(challenge.Key?.id).toBe(passwordChangeKey(email));
  expect(challenge.ExpressionAttributeValues?.[':hash']).toBe(passwordChangeDigest(email, sentCode, process.env.JWT_SECRET!, token));
});

test('recovery sends a distinct code only for accounts with a recovery backup', async () => {
  expect((await invoke(requestCode, {email, purpose: 'recover-password'})).statusCode).toBe(200);
  expect(sendMail).not.toHaveBeenCalled();
  db.reset(); db.on(GetCommand).resolves({Item: {email, recoveryBackup: {version: 1}}}); db.on(UpdateCommand).resolves({});
  expect((await invoke(requestCode, {email, purpose: 'recover-password'})).statusCode).toBe(200);
  const sent = sendMail.mock.calls[0][0];
  const sentCode = sent.text.match(/\b\d{8}\b/)[0];
  const challenge = db.commandCalls(UpdateCommand).at(-1)!.args[0].input;
  expect(challenge.Key?.id).toBe(passwordRecoveryKey(email));
  expect(challenge.ExpressionAttributeValues?.[':hash']).toBe(passwordRecoveryDigest(email, sentCode, process.env.JWT_SECRET!));
  expect(sent.subject).toBe('QuantumVault password recovery code');
});

test('creates the recovery backup with the account and hashes its verifier', async () => {
  const recoveryBackup = { version: 1, ciphertext: Buffer.alloc(2416).toString('base64'), nonce: Buffer.alloc(12).toString('base64') };
  const recoveryVerifier = 'd'.repeat(64);
  db.on(UpdateCommand).resolves({Attributes: {codeHash: codeDigest(email, code, process.env.JWT_SECRET!)}});
  db.on(TransactWriteCommand).resolves({});
  expect((await invoke(register, {...registration, recoveryBackup, recoveryVerifier})).statusCode).toBe(200);
  const account = db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems![1].Put!.Item!;
  expect(account.recoveryBackup).toEqual(recoveryBackup);
  expect(await bcrypt.compare(recoveryVerifier, account.recoveryVerifierHash)).toBe(true);
  expect(account.recoveryVerifier).toBeUndefined();
  expect(account.sessionVersion).toBe(0);
});

test('registering the same email after deletion creates a fresh identity and empty account', async () => {
 db.on(UpdateCommand).resolves({Attributes:{codeHash:codeDigest(email,code,process.env.JWT_SECRET!)}});
 db.on(TransactWriteCommand).resolves({});
 const first=await invoke(register,registration);
 expect(first.statusCode).toBe(200);
 const second=await invoke(register,registration); // Users lookup is empty again after completed deletion.
 expect(second.statusCode).toBe(200);
 const accounts=db.commandCalls(TransactWriteCommand).map(c=>c.args[0].input.TransactItems![1].Put!.Item!);
 expect(accounts[0].accountId).toBeTruthy();
 expect(accounts[0].accountId).not.toBe(accounts[1].accountId);
 expect(accounts[1]).toMatchObject({storageUsed:0,sessionVersion:0,email});
 expect(accounts[1].vaultState).toBeUndefined();
 expect(verifyJwt(JSON.parse(second.body).token,process.env.JWT_SECRET!)?.accountId).toBe(accounts[1].accountId);
});
