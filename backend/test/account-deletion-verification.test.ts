import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { SSMClient, GetParameterCommand } from '@aws-sdk/client-ssm';
import nodemailer from 'nodemailer';
import * as bcrypt from 'bcryptjs';
import { signJwt } from '../lambdas/auth-utils';
import { accountDeletionDigest, accountDeletionKey, passwordChangeDigest } from '../lambdas/verification-utils';
import { handler } from '../lambdas/request-verification';
jest.mock('nodemailer', () => ({ __esModule: true, default: { createTransport: jest.fn() } }));
const db = mockClient(DynamoDBDocumentClient), ssm = mockClient(SSMClient), sendMail = jest.fn();
const email = 'person@example.com', auth = 'a'.repeat(64), token = signJwt({ email }, process.env.JWT_SECRET!);
const call = (hash: string, useToken = token) => (handler as any)({ headers: { authorization: `Bearer ${useToken}` }, body: JSON.stringify({purpose: 'delete-account', currentAuthHash: hash, email: 'other@example.com'}), requestContext: {identity: {sourceIp: '192.0.2.1'}} }, {}, () => {});
beforeEach(async () => { db.reset(); ssm.reset(); sendMail.mockReset().mockResolvedValue({}); (nodemailer.createTransport as jest.Mock).mockReturnValue({sendMail}); db.on(GetCommand).resolves({ Item: { email, passwordHash: await bcrypt.hash(auth, 4) } }); db.on(UpdateCommand).resolves({}); ssm.on(GetParameterCommand).resolves({Parameter: {Value: 'test'}}); });
test('requires a valid session and correct password before sending a deletion code', async () => {
 expect((await call(auth, 'invalid')).statusCode).toBe(401);
 expect((await call('b'.repeat(64))).statusCode).toBe(401);
 expect(sendMail).not.toHaveBeenCalled();
});
test('sends a session-bound deletion-only code to the account owner', async () => {
 expect((await call(auth)).statusCode).toBe(200);
 const mail = sendMail.mock.calls[0][0];
 expect(mail.to).toBe(email); expect(mail.subject).toBe('QuantumVault account deletion verification code');
 const code = mail.text.match(/\b\d{8}\b/)[0];
 const challenge = db.commandCalls(UpdateCommand).at(-1)!.args[0].input;
 expect(challenge.Key?.id).toBe(accountDeletionKey(email));
 expect(challenge.ExpressionAttributeValues?.[':hash']).toBe(accountDeletionDigest(email, code, process.env.JWT_SECRET!, token));
 expect(accountDeletionDigest(email, code, process.env.JWT_SECRET!, token)).not.toBe(passwordChangeDigest(email, code, process.env.JWT_SECRET!, token));
 expect(JSON.stringify(challenge)).not.toContain(code);
});
