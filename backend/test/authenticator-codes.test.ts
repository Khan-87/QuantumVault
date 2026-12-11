import { authenticatorUri, backupCodeDigest, createAuthenticatorSecret, createBackupCodes, matchesBackupDigest } from '../lambdas/authenticator-codes';
import { base32 } from '../lambdas/totp';

test('creates a standard provisioning URI with an escaped account label', () => {
  const secret = createAuthenticatorSecret();
  expect(secret).toHaveLength(20);
  expect(createAuthenticatorSecret()).not.toEqual(secret);
  const uri = new URL(authenticatorUri('person+test@example.com', secret));
  expect(uri.protocol).toBe('otpauth:');
  expect(uri.hostname).toBe('totp');
  expect(decodeURIComponent(uri.pathname)).toBe('/QuantumVault:person+test@example.com');
  expect(uri.searchParams.get('secret')).toBe(base32(secret));
  expect(uri.searchParams.get('issuer')).toBe('QuantumVault');
  expect(uri.searchParams.get('period')).toBe('30');
});
test('backup codes are random, normalized and bound to the account', () => {
  const codes=createBackupCodes();
  expect(codes).toHaveLength(10);
  expect(new Set(codes).size).toBe(10);
  expect(codes[0]).toMatch(/^[A-F0-9]{5}(-[A-F0-9]{5}){3}$/);
  const expected=backupCodeDigest('test-only-key','account-a',codes[0]);
  expect(matchesBackupDigest(expected,backupCodeDigest('test-only-key','account-a',codes[0].toLowerCase().replace(/-/g,'')))).toBe(true);
  expect(matchesBackupDigest(expected,backupCodeDigest('test-only-key','account-b',codes[0]))).toBe(false);
  expect(matchesBackupDigest(expected,backupCodeDigest('other-key','account-a',codes[0]))).toBe(false);
  expect(()=>backupCodeDigest('test-only-key','account-a','123')).toThrow();
});
