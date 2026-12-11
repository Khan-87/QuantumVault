import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';
import { signJwt, verifyAccountSession } from '../lambdas/auth-utils';
const db = mockClient(DynamoDBDocumentClient);
const secret = process.env.JWT_SECRET!;
const email = 'person@example.com';
beforeEach(() => db.reset());
test('legacy sessions remain valid only before the first reset', async () => {
  const token = signJwt({ email }, secret);
  db.on(GetCommand).resolves({ Item: {} });
  expect(await verifyAccountSession(token, secret)).toMatchObject({ email });
  db.on(GetCommand).resolves({ Item: { sessionVersion: 1 } });
  expect(await verifyAccountSession(token, secret)).toBeNull();
  expect(await verifyAccountSession(signJwt({ email, sessionVersion: 1 }, secret), secret)).toMatchObject({ email });
  expect(db.commandCalls(GetCommand)[0].args[0].input.ConsistentRead).toBe(true);
});
test('rejects missing accounts, unavailable storage, and malformed versions', async () => {
  db.on(GetCommand).resolves({});
  expect(await verifyAccountSession(signJwt({ email }, secret), secret)).toBeNull();
  db.on(GetCommand).rejects(new Error('offline'));
  expect(await verifyAccountSession(signJwt({ email }, secret), secret)).toBeNull();
  db.resetHistory();
  expect(await verifyAccountSession(signJwt({ email, sessionVersion: '0' }, secret), secret)).toBeNull();
  expect(await verifyAccountSession('invalid', secret)).toBeNull();
  expect(db.commandCalls(GetCommand)).toHaveLength(0);
});

test('all protected handlers reject an old token after reset', async () => {
  db.on(GetCommand).resolves({ Item: { sessionVersion: 1 } });
  const modules = [
    '../lambdas/setup-recovery', '../lambdas/change-password', '../lambdas/folder-file-access',
    '../lambdas/folder-sharing', '../lambdas/sharing', '../lambdas/vault-state',
    '../lambdas/update-metadata', '../lambdas/list-files', '../lambdas/get-download-url',
    '../lambdas/confirm-upload', '../lambdas/get-upload-url', '../lambdas/delete-file',
    '../lambdas/request-verification',
  ];
  for (const path of modules) {
    const { handler } = require(path);
    const response = await handler({ headers: { Authorization: `Bearer ${signJwt({ email }, secret)}` }, body: JSON.stringify({purpose: 'change-password'}) }, {}, () => {});
    expect({ path, status: response.statusCode }).toEqual({ path, status: 401 });
  }
});

test('a deletion lock rejects even tokens with the current account version', async () => {
 db.on(GetCommand).resolves({Item:{sessionVersion:0,deletionState:'pending'}});
 expect(await verifyAccountSession(signJwt({email,sessionVersion:0},secret),secret)).toBeNull();
});

test('email reuse never revives old legacy or generation-bound tokens at version zero', async () => {
 db.on(GetCommand).resolves({Item:{accountId:'new-account',sessionVersion:0}});
 expect(await verifyAccountSession(signJwt({email},secret),secret)).toBeNull();
 expect(await verifyAccountSession(signJwt({email,accountId:'old-account',sessionVersion:0},secret),secret)).toBeNull();
 expect(await verifyAccountSession(signJwt({email,accountId:'new-account',sessionVersion:0},secret),secret)).toMatchObject({email,accountId:'new-account'});
});
