import { backupCodeDigest, createBackupCodes } from '../lambdas/authenticator-codes';
import { encryptTotpSecret, totp } from '../lambdas/totp';
import { verifyAuthenticatorProof } from '../lambdas/authenticator-verification';
const master = 'test-master', secret = Buffer.from('12345678901234567890'), counter = 100;
const backup = createBackupCodes()[0];
const account = {email:'one@example.com', accountId:'account-1', totpEnabled:true, totpLastCounter:99,
  totpSecret:encryptTotpSecret(secret,master,'account-1'), totpBackupHashes:[backupCodeDigest(master,'account-1',backup)]};
test('returns a counter update for valid TOTP, rejecting reused or expired codes', () => {
  const code=totp(secret,counter);
  expect(verifyAuthenticatorProof(account,master,code,counter*30000)).toEqual({kind:'totp',previousCounter:99,counter});
  expect(verifyAuthenticatorProof({...account,totpLastCounter:counter},master,code,counter*30000)).toBeNull();
  expect(verifyAuthenticatorProof(account,master,code,(counter+2)*30000)).toBeNull();
});
test('returns a removal operation for a correct backup code', () => {
  const proof=verifyAuthenticatorProof(account,master,backup);
  expect(proof).toMatchObject({kind:'backup',remaining:[]});
  expect(verifyAuthenticatorProof({...account,totpBackupHashes:[]},master,backup)).toBeNull();
  expect(verifyAuthenticatorProof(account,master,'not-a-code')).toBeNull();
});
test('fails closed for disabled or missing authenticator material', () => {
  expect(verifyAuthenticatorProof({...account,totpEnabled:false},master,backup)).toBeNull();
  expect(verifyAuthenticatorProof({...account,totpSecret:undefined},master,backup)).toBeNull();
  expect(verifyAuthenticatorProof(account,'',backup)).toBeNull();
});
