import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { signJwt } from '../lambdas/auth-utils';
import { accountDeletionDigest } from '../lambdas/verification-utils';
import { handler } from '../lambdas/verify-account-deletion';
const db = mockClient(DynamoDBDocumentClient), email = 'person@example.com', code = '12345678';
const token = signJwt({email}, process.env.JWT_SECRET!);
const call = (value: string, useToken = token) => (handler as any)({headers: {Authorization: `Bearer ${useToken}`}, body: JSON.stringify({code: value})}, {}, () => {});
beforeEach(() => { db.reset(); db.on(GetCommand).resolves({Item: {}}); db.on(UpdateCommand).resolvesOnce({Attributes: {codeHash: accountDeletionDigest(email, code, process.env.JWT_SECRET!, token)}}).resolvesOnce({}); });
test('marks a correct, unexpired code verified without deleting an account', async () => {
 expect((await call(code)).statusCode).toBe(200);
 const updates = db.commandCalls(UpdateCommand);
 expect(updates).toHaveLength(2);
 expect(updates[0].args[0].input.ConditionExpression).toContain('attempts < :limit');
 expect(updates[1].args[0].input.ConditionExpression).toContain('attribute_not_exists(verifiedAt)');
 expect(updates[1].args[0].input.ConditionExpression).toContain('expiresAt > :now');
});
test('rejects invalid codes, sessions and already consumed codes', async () => {
 expect((await call('00000000')).statusCode).toBe(400);
 expect(db.commandCalls(UpdateCommand)).toHaveLength(1);
 expect((await call(code, 'bad')).statusCode).toBe(401);
 db.on(UpdateCommand).rejects(Object.assign(new Error(), {name: 'ConditionalCheckFailedException'}));
 expect((await call(code)).statusCode).toBe(400);
});
