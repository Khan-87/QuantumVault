import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** RFC 4648 base32 encoding for the authenticator provisioning URI. */
export function base32(bytes: Uint8Array): string {
  let bits = 0, value = 0, output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { bits -= 5; output += alphabet[(value >>> bits) & 31]; }
    value &= (1 << bits) - 1;
  }
  if (bits) output += alphabet[(value << (5 - bits)) & 31];
  return output;
}

/** HOTP truncation per RFC 4226; TOTP uses a 30-second time counter. */
export function totp(secret: Uint8Array, counter: number, digits = 6): string {
  if (!Number.isSafeInteger(counter) || counter < 0 || ![6, 8].includes(digits)) throw new Error('Invalid OTP parameters');
  const message = Buffer.alloc(8); message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac('sha1', secret).update(message).digest();
  const offset = digest[digest.length - 1] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits).padStart(digits, '0');
}

/** Returns the matching counter, allowing a caller to atomically reject replay. */
export function verifyTotp(secret: Uint8Array, code: string, lastCounter: number, nowMs = Date.now()): number | null {
  if (!/^\d{6}$/.test(code) || !Number.isSafeInteger(lastCounter)) return null;
  const current = Math.floor(nowMs / 30000);
  for (const counter of [current - 1, current, current + 1]) {
    if (counter < 0 || counter <= lastCounter) continue;
    if (timingSafeEqual(Buffer.from(totp(secret, counter)), Buffer.from(code))) return counter;
  }
  return null;
}

/** Isolate OTP material from other secrets and bind ciphertext to its account. */
function encryptionKey(master: string): Buffer {
  if (!master) throw new Error('Missing OTP encryption key');
  return createHash('sha256').update('qv-totp-encryption-v1\0').update(master).digest();
}
export function encryptTotpSecret(secret: Uint8Array, master: string, accountId: string): string {
  if (!accountId) throw new Error('Missing account binding');
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', encryptionKey(master), iv);
  cipher.setAAD(Buffer.from(accountId));
  const encrypted = Buffer.concat([cipher.update(secret), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}
export function decryptTotpSecret(value: string, master: string, accountId: string): Buffer {
  if (!accountId) throw new Error('Missing account binding');
  const raw = Buffer.from(value, 'base64');
  if (raw.length < 29) throw new Error('Invalid OTP secret');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(master), raw.subarray(0, 12));
  decipher.setAAD(Buffer.from(accountId)); decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]);
}
