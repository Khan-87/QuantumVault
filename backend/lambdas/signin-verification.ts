import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'crypto';

/** A new opaque challenge ID is issued after the password has been validated. */
export const newSigninChallengeId = () => randomBytes(32).toString('base64url');
export const newSigninEmailCode = () => randomInt(100_000_000).toString().padStart(8, '0');

/** Challenge keys are not derived from email addresses and cannot be guessed. */
export const signinChallengeKey = (id: string) => {
  if (!/^[A-Za-z0-9_-]{43}$/.test(id)) throw new Error('Invalid sign-in challenge');
  return `signin#${id}`;
};

/** Bind a code to one challenge and one account lifetime. */
export function signinEmailDigest(master: string, id: string, accountId: string, code: string): string {
  if (!master || !accountId || !/^\d{8}$/.test(code)) throw new Error('Invalid sign-in verification');
  signinChallengeKey(id);
  return createHmac('sha256', master).update('qv-signin-email-v1\0').update(id).update('\0').update(accountId).update('\0').update(code).digest('hex');
}

export function matchesSigninEmailDigest(expected: unknown, actual: string): boolean {
  if (typeof expected !== 'string' || !/^[a-f0-9]{64}$/.test(expected) || !/^[a-f0-9]{64}$/.test(actual)) return false;
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(actual, 'hex'));
}
