import { AuthenticatorProof } from './authenticator-verification';

/**
 * Extend an account condition so the verified factor is consumed in the same
 * transaction as the login challenge. A second request with the same TOTP or
 * backup code cannot satisfy the condition after the first request commits.
 */
export function authenticatorTransactionUpdate(account: Record<string, any>, proof: AuthenticatorProof,
  condition: {ConditionExpression: string; ExpressionAttributeValues: Record<string, any>}) {
  const values: Record<string, any> = {...condition.ExpressionAttributeValues, ':qvTotpSecret': account.totpSecret};
  let conditionExpression = `${condition.ConditionExpression} AND totpSecret = :qvTotpSecret`;
  let updateExpression: string;
  if (proof.kind === 'totp') {
    values[':qvCounter'] = proof.counter;
    if (account.totpLastCounter === undefined) conditionExpression += ' AND attribute_not_exists(totpLastCounter)';
    else { values[':qvLastCounter'] = proof.previousCounter; conditionExpression += ' AND totpLastCounter = :qvLastCounter'; }
    updateExpression = 'SET totpLastCounter = :qvCounter';
  } else {
    values[':qvPreviousBackup'] = account.totpBackupHashes;
    values[':qvRemainingBackup'] = proof.remaining;
    conditionExpression += ' AND totpBackupHashes = :qvPreviousBackup';
    updateExpression = 'SET totpBackupHashes = :qvRemainingBackup';
  }
  return {ConditionExpression: conditionExpression, ExpressionAttributeValues: values, UpdateExpression: updateExpression};
}
