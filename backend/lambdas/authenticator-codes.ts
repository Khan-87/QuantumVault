import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { base32 } from './totp';

/** Generate a 160-bit authenticator secret compatible with common TOTP apps. */
export function createAuthenticatorSecret(): Buffer {
  return randomBytes(20);
}

/** The URI contains a secret: return only to the authenticated enrollment session. */
export function authenticatorUri(email: string, secret: Uint8Array): string {
  if (!email || secret.length !== 20) throw new Error('Invalid authenticator enrollment');
  const label = encodeURIComponent(`QuantumVault:${email}`);
  return `otpauth://totp/${label}?secret=${base32(secret)}&issuer=QuantumVault&algorithm=SHA1&digits=6&period=30`;
}

/** Backup codes carry 80 bits of random entropy and are displayed only at enrollment. */
export function createBackupCodes(): string[] {
  return Array.from({length: 10}, () => {
    const value = randomBytes(10).toString('hex').toUpperCase();
    return `${value.slice(0,5)}-${value.slice(5,10)}-${value.slice(10,15)}-${value.slice(15)}`;
  });
}

export function backupCodeDigest(master: string, accountId: string, code: string): string {
  if (!master || !accountId || typeof code !== 'string') throw new Error('Invalid backup code');
  const normalized = code.toUpperCase().replace(/[-\s]/g, '');
  if (!/^[0-9A-F]{20}$/.test(normalized)) throw new Error('Invalid backup code');
  return createHmac('sha256', master).update('qv-totp-backup-v1\0').update(accountId).update('\0').update(normalized).digest('hex');
}

export function matchesBackupDigest(expected: unknown, actual: string): boolean {
  if (typeof expected !== 'string' || !/^[a-f0-9]{64}$/.test(expected) || !/^[a-f0-9]{64}$/.test(actual)) return false;
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(actual, 'hex'));
}
