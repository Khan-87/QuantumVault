import { createHmac } from 'crypto';

export const CODE_LIFETIME_SECONDS = 10 * 60;
export const RESEND_SECONDS = 60;
export const MAX_ATTEMPTS = 5;
export const normalizeEmail = (value: unknown) => typeof value === 'string' ? value.trim().toLowerCase() : '';
export const validEmail = (email: string) => email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
export const challengeKey = (email: string) => `email#${email}`;
export function codeDigest(email: string, code: string, secret: string): string {
  return createHmac('sha256', secret).update(`qv-email-code-v1\0${email}\0${code}`).digest('hex');
}

/** Password-change challenges are distinct from signup and bound to the current session. */
export const passwordChangeKey = (email: string) => `password-change#${email}`;
export const passwordChangeDigest = (email: string, code: string, secret: string, token: string) =>
  createHmac('sha256', secret).update(`qv-password-change-v1\0${email}\0${token}\0${code}`).digest('hex');

/** Recovery challenges are independent of registration and password-change codes. */
export const passwordRecoveryKey = (email: string) => `password-recovery#${email}`;
export const passwordRecoveryDigest = (email: string, code: string, secret: string) =>
  createHmac('sha256', secret).update(`qv-password-recovery-v1\0${email}\0${code}`).digest('hex');

/** Deletion codes cannot authorize any other operation and are bound to the session. */
export const accountDeletionKey = (email: string) => `account-deletion#${email}`;
export const accountDeletionDigest = (email: string, code: string, secret: string, token: string) =>
  createHmac('sha256', secret).update(`qv-account-deletion-v1\0${email}\0${token}\0${code}`).digest('hex');
