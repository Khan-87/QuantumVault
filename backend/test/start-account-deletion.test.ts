import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { createHmac } from 'crypto';
import { signJwt } from '../lambdas/auth-utils';
import { handler } from '../lambdas/start-account-deletion';
const db = mockClient(DynamoDBDocumentClient), email = 'person@example.com', secret = process.env.JWT_SECRET!;
const token = signJwt({ email }, secret);
const call = (body: object, bearer = token) => (handler as any)({ headers: { authorization: `Bearer ${bearer}` }, body: JSON.stringify(body) }, {}, () => {});
beforeEach(() => { db.reset(); db.on(GetCommand).resolves({ Item: {passwordHash: 'stored-hash'} }); db.on(TransactWriteCommand).resolves({}); process.env.ACCOUNT_DELETION_JOBS_TABLE = 'jobs'; });
test('requires explicit final confirmation and a valid session', async () => {
 expect((await call({})).statusCode).toBe(400);
 expect((await call({confirm: true}, 'invalid')).statusCode).toBe(401);
 expect(db.commandCalls(TransactWriteCommand)).toHaveLength(0);
});
test('atomically consumes session-bound verification, locks the account and creates a delayed job', async () => {
 expect((await call({ confirm: true })).statusCode).toBe(202);
 const entries = db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems!;
 expect(entries).toHaveLength(3);
 expect(entries[0].Delete?.ConditionExpression).toContain('verifiedSession = :session');
 expect(entries[0].Delete?.ExpressionAttributeValues?.[':session']).toBe(createHmac('sha256', secret).update('qv-deletion-session-v1\0').update(token).digest('hex'));
 expect(entries[0].Delete?.ConditionExpression).toContain('expiresAt > :now');
 expect(entries[1].Update?.ConditionExpression).toContain('attribute_not_exists(deletionState)');
 expect(entries[1].Update?.ExpressionAttributeValues?.[':next']).toBe(1);
 expect(entries[2].Put?.Item?.notBefore - entries[2].Put?.Item?.createdAt).toBe(1800);
});
test('refuses expired or already-consumed confirmations', async () => {
 db.on(TransactWriteCommand).rejects(Object.assign(new Error(), {name: 'TransactionCanceledException'}));
 expect((await call({ confirm: true })).statusCode).toBe(409);
});

test('a repeated final submission acknowledges the same deletion job after a lost response', async () => {
 const digest=createHmac('sha256', secret).update('qv-deletion-session-v1\0').update(token).digest('hex');
 db.on(GetCommand).resolves({Item:{deletionState:'pending',deletionJobId:digest}});
 expect((await call({confirm:true})).statusCode).toBe(202);
 expect(db.commandCalls(TransactWriteCommand)).toHaveLength(0);
});
