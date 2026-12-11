import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import * as bcrypt from 'bcryptjs';
import { signJwt } from '../lambdas/auth-utils';
import { handler } from '../lambdas/setup-recovery';

const db = mockClient(DynamoDBDocumentClient);
const email = 'person@example.com', auth = 'a'.repeat(64), verifier = 'b'.repeat(64);
const token = signJwt({ email }, process.env.JWT_SECRET!);
const backup = { version: 1, ciphertext: Buffer.alloc(2416).toString('base64'), nonce: Buffer.alloc(12).toString('base64') };
const call = (body: object, bearer = token) => (handler as any)({ headers: { authorization: `Bearer ${bearer}` }, body: JSON.stringify(body) }, {}, () => {});
beforeEach(async () => { db.reset(); db.on(GetCommand).resolves({ Item: { passwordHash: await bcrypt.hash(auth, 4) } }); db.on(TransactWriteCommand).resolves({}); });
test('requires authentication, current password, and valid encrypted backup', async () => {
  expect((await call({ currentAuthHash: auth, recoveryVerifier: verifier, backup }, 'bad')).statusCode).toBe(401);
  expect((await call({ currentAuthHash: 'c'.repeat(64), recoveryVerifier: verifier, backup })).statusCode).toBe(401);
  expect((await call({ currentAuthHash: auth, recoveryVerifier: verifier, backup: { ...backup, nonce: '' } })).statusCode).toBe(400);
  expect(db.commandCalls(UpdateCommand)).toHaveLength(0);
});
test('stores encrypted backup and hashed verifier only once for unchanged account', async () => {
  expect((await call({ currentAuthHash: auth, recoveryVerifier: verifier, backup })).statusCode).toBe(200);
  const input = db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems![0].Update!;
  expect(input.ConditionExpression).toContain('attribute_not_exists(recoveryBackup)');
  expect(input.ConditionExpression).toContain('passwordHash = :previous');
  expect(input.ExpressionAttributeValues?.[':backup']).toEqual(backup);
  expect(await bcrypt.compare(verifier, input.ExpressionAttributeValues?.[':verifier'])).toBe(true);
  expect(JSON.stringify(input)).not.toContain(verifier);
});
