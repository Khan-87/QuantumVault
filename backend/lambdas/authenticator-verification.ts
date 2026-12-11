import { backupCodeDigest, matchesBackupDigest } from './authenticator-codes';
import { decryptTotpSecret, verifyTotp } from './totp';

/** A successful check is not sufficient until its returned change is committed atomically. */
export type AuthenticatorProof =
  | { kind: 'totp'; previousCounter: number; counter: number }
  | { kind: 'backup'; digest: string; remaining: string[] };

export function verifyAuthenticatorProof(account: Record<string, any>, master: string, value: string, nowMs = Date.now()): AuthenticatorProof | null {
  if (!account.totpEnabled || typeof account.totpSecret !== 'string' || typeof value !== 'string' || !master) return null;
  const binding = String(account.accountId || account.email || '');
  if (!binding) return null;
  const lastCounter = account.totpLastCounter ?? -1;
  if (!Number.isSafeInteger(lastCounter)) return null;
  if (/^\d{6}$/.test(value)) {
    const secret = decryptTotpSecret(account.totpSecret, master, binding);
    try {
      const counter = verifyTotp(secret, value, lastCounter, nowMs);
      return counter === null ? null : {kind: 'totp', previousCounter: lastCounter, counter};
    } finally { secret.fill(0); }
  }
  if (!Array.isArray(account.totpBackupHashes) || account.totpBackupHashes.some((x: unknown) => typeof x !== 'string')) return null;
  let digest: string;
  try { digest = backupCodeDigest(master, binding, value); } catch { return null; }
  const index = account.totpBackupHashes.findIndex((hash: string) => matchesBackupDigest(hash, digest));
  if (index < 0) return null;
  return {kind: 'backup', digest, remaining: account.totpBackupHashes.filter((_: string, i: number) => i !== index)};
}
