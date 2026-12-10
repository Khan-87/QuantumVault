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
