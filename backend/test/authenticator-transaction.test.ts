import { authenticatorTransactionUpdate } from '../lambdas/authenticator-transaction';
const condition = {ConditionExpression:'sessionVersion = :version',ExpressionAttributeValues:{':version':3}};
it('conditions the counter update on the exact previously verified counter and secret', () => {
  const update=authenticatorTransactionUpdate({totpSecret:'encrypted',totpLastCounter:12},{kind:'totp',previousCounter:12,counter:13},condition);
  expect(update.ConditionExpression).toContain('totpLastCounter = :qvLastCounter');
  expect(update.ConditionExpression).toContain('totpSecret = :qvTotpSecret');
  expect(update.ExpressionAttributeValues).toMatchObject({':qvLastCounter':12,':qvCounter':13,':qvTotpSecret':'encrypted',':version':3});
});
it('compares the full original backup-code set before removing a code', () => {
  const update=authenticatorTransactionUpdate({totpSecret:'encrypted',totpBackupHashes:['a','b']},{kind:'backup',digest:'a',remaining:['b']},condition);
  expect(update.ConditionExpression).toContain('totpBackupHashes = :qvPreviousBackup');
  expect(update.ExpressionAttributeValues[':qvPreviousBackup']).toEqual(['a','b']);
  expect(update.ExpressionAttributeValues[':qvRemainingBackup']).toEqual(['b']);
});
