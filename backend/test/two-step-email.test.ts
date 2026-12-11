import { createHash } from 'crypto';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { SSMClient, GetParameterCommand } from '@aws-sdk/client-ssm';
import * as bcrypt from 'bcryptjs';
import { signJwt, verifyJwt } from '../lambdas/auth-utils';
import { handler as login } from '../lambdas/login';
import { handler as settings } from '../lambdas/two-step-settings';
import { accountFingerprint } from '../lambdas/two-step-email';
import { signinEmailDigest } from '../lambdas/signin-verification';
const sendMail = jest.fn().mockResolvedValue({});
jest.mock('nodemailer', () => ({ __esModule: true, default: {createTransport: () => ({sendMail: (...args: any[]) => sendMail(...args)})} }));
const db = mockClient(DynamoDBDocumentClient), ssm = mockClient(SSMClient);
const email = 'person@example.com', authHash = 'a'.repeat(64), secret = process.env.JWT_SECRET!;
const id = 'a'.repeat(43), code = '12345678';
let account: Record<string, any>;
const invoke = async (handler: any, data: object, token = '', httpMethod = 'POST') => {
  const response = await handler({ httpMethod, headers: {Authorization: `Bearer ${token}`}, body: JSON.stringify(data), requestContext: {identity: {sourceIp: '192.0.2.1'}} }, {}, () => {});
  return {status: response.statusCode, data: JSON.parse(response.body)};
};
function challenge(purpose = 'signin', token?: string) {
  const fingerprint = accountFingerprint(account);
  db.on(UpdateCommand, {Key: {id: `signin#${id}`}}).resolves({Attributes: {
    email, purpose, fingerprint, ...(token ? {sessionBinding: createHash('sha256').update(token).digest('hex')} : {}), attempts: 1, expiresAt: Math.floor(Date.now()/1000)+600,
    codeHash: signinEmailDigest(secret, id, fingerprint, code),
  }});
}
beforeEach(async () => {
  db.reset(); ssm.reset(); sendMail.mockClear();
  account = {email, accountId: 'generation-1', passwordHash: await bcrypt.hash(authHash, 4), sessionVersion: 0,
    encryptedPrivateKey: 'encrypted-private-key', privateKeyNonce: 'nonce', kyberPublicKey: 'public-key'};
  db.on(GetCommand).callsFake(() => ({Item: {...account}}));
  db.on(UpdateCommand).resolves({}); db.on(PutCommand).resolves({}); db.on(TransactWriteCommand).resolves({});
  ssm.on(GetParameterCommand).resolves({Parameter: {Value: 'test-password'}});
});
test('existing accounts without email verification can sign in', async () => {
  const result = await invoke(login, {email, authHash});
  expect(result.status).toBe(200);
  expect(verifyJwt(result.data.token, secret)).toMatchObject({email, accountId: 'generation-1', sessionVersion: 0});
  expect(sendMail).not.toHaveBeenCalled();
});
test('password alone returns only a challenge, never session or private-key backup', async () => {
  account.emailTwoFactor = true;
  const result = await invoke(login, {email, authHash});
  expect(result.status).toBe(200);
  expect(result.data).toMatchObject({requiresTwoFactor: true, expiresIn: 600});
  expect(result.data.token).toBeUndefined(); expect(result.data.encryptedPrivateKey).toBeUndefined();
  expect(sendMail).toHaveBeenCalledTimes(1);
  const row = db.commandCalls(PutCommand)[0].args[0].input.Item!;
  expect(row.codeHash).toMatch(/^[a-f0-9]{64}$/);
  expect(row).not.toHaveProperty('code'); expect(row).not.toHaveProperty('authHash');
});
test('incorrect password does not create or send a challenge', async () => {
  account.emailTwoFactor = true;
  expect((await invoke(login, {email, authHash: 'b'.repeat(64)})).status).toBe(401);
  expect(sendMail).not.toHaveBeenCalled(); expect(db.commandCalls(PutCommand)).toHaveLength(0);
});
test('valid code consumes challenge atomically with current account condition before releasing keys', async () => {
  account.emailTwoFactor = true; challenge();
  const result = await invoke(login, {action:'verify', challengeId:id, code});
  expect(result.status).toBe(200); expect(result.data.encryptedPrivateKey).toBe('encrypted-private-key');
  const items = db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems!;
  expect(items[0].Delete?.ConditionExpression).toContain('attempts <= :limit');
  expect(items[1].ConditionCheck?.ConditionExpression).toContain('sessionVersion = :version');
  expect(items[1].ConditionCheck?.ConditionExpression).toContain('accountId = :account');
});
test.each(['expired', 'too many attempts', 'already consumed'])('%s challenge returns no session', async () => {
  db.on(UpdateCommand, {Key:{id:`signin#${id}`}}).rejects({name: 'ConditionalCheckFailedException'});
  const result = await invoke(login, {action:'verify', challengeId:id, code});
  expect(result.status).toBe(400); expect(result.data.token).toBeUndefined(); expect(db.commandCalls(TransactWriteCommand)).toHaveLength(0);
});
test('wrong code increments attempt budget without granting access', async () => {
  account.emailTwoFactor = true; challenge();
  const result = await invoke(login, {action:'verify', challengeId:id, code:'99999999'});
  expect(result.status).toBe(400); expect(db.commandCalls(TransactWriteCommand)).toHaveLength(0);
  expect(db.commandCalls(UpdateCommand).at(-1)?.args[0].input.UpdateExpression).toBe('ADD attempts :one');
});
test.each(['accountId', 'passwordHash', 'sessionVersion', 'emailTwoFactor', 'deletionState'])('changing %s invalidates an outstanding challenge', async field => {
  account.emailTwoFactor = true; challenge(); account[field] = field === 'emailTwoFactor' ? false : 'changed';
  expect((await invoke(login, {action:'verify', challengeId:id, code})).status).toBe(409);
  expect(db.commandCalls(TransactWriteCommand)).toHaveLength(0);
});
test('losing a concurrent transaction never releases a JWT', async () => {
  account.emailTwoFactor = true; challenge();
  db.on(TransactWriteCommand).rejects({name:'TransactionCanceledException'});
  const result = await invoke(login, {action:'verify', challengeId:id, code});
  expect(result.status).toBe(400); expect(result.data.token).toBeUndefined();
});
test('verification enrollment requires password, email, and then revokes sessions', async () => {
  const token=signJwt({email, accountId: account.accountId, sessionVersion:0},secret);
  const start = await invoke(settings, {action:'start', purpose:'enable-email', authHash},token);
  expect(start.status).toBe(200); expect(db.commandCalls(TransactWriteCommand)).toHaveLength(0);
  challenge('enable-email', token);
  const finish = await invoke(settings, {action:'confirm', purpose:'enable-email', challengeId:id, code},token);
  expect(finish.status).toBe(200); expect(finish.data.signInAgain).toBe(true);
  const update=db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems![1].Update!;
  expect(update.UpdateExpression).toContain('ADD sessionVersion :one');
  expect(update.ExpressionAttributeValues?.[':next']).toBe(true);
});
test('disabling requires verified email and atomically revokes sessions', async () => {
  account.emailTwoFactor=true;
  const token=signJwt({email, accountId: account.accountId, sessionVersion:0},secret);
  challenge('disable-email', token);
  expect((await invoke(settings, {action:'confirm',purpose:'disable-email',challengeId:id,code},token)).status).toBe(200);
  expect(db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems![1].Update!.ExpressionAttributeValues?.[':next']).toBe(false);
});
test('reauthentication uses a current authenticated session, never a password-only bypass', async () => {
  account.emailTwoFactor=true;
  expect((await invoke(login, {action:'reauthenticate',email,authHash})).status).toBe(401);
  const token=signJwt({email,accountId:account.accountId,sessionVersion:0},secret);
  const result=await invoke(login,{action:'reauthenticate',email,authHash},token);
  expect(result.status).toBe(200); expect(result.data.token).toBe(token); expect(sendMail).not.toHaveBeenCalled();
  account.sessionVersion=1;
  expect((await invoke(login,{action:'reauthenticate',email,authHash},token)).status).toBe(401);
});
test('request limits fail closed before looking up credentials', async () => {
  db.on(UpdateCommand).rejects({name:'ConditionalCheckFailedException'});
  expect((await invoke(login,{email,authHash})).status).toBe(429);
  expect(db.commandCalls(GetCommand)).toHaveLength(0); expect(sendMail).not.toHaveBeenCalled();
});
test('unknown authenticator state cannot silently fall back to password or email only', async () => {
  account.totpEnabled=true;
  expect((await invoke(login,{email,authHash})).status).toBe(403);
});

test('enrollment code cannot be confirmed from another session', async () => {
  const token=signJwt({email,accountId:account.accountId,sessionVersion:0},secret);
  challenge('enable-email', 'different-session');
  expect((await invoke(settings,{action:'confirm',purpose:'enable-email',challengeId:id,code},token)).status).toBe(400);
  expect(db.commandCalls(TransactWriteCommand)).toHaveLength(0);
});
