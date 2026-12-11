import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';
import * as crypto from 'crypto';

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': process.env.FRONTEND_ORIGIN || 'https://quantumvault0.netlify.app',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,HEAD,OPTIONS',
};

/**
 * Stable storage namespace for one account lifetime.
 *
 * File rows must not contain the user's email address: the server already needs
 * it in the Users table for login, but there is no reason to duplicate it into
 * every file record or S3 object key. New accounts have a random accountId, so
 * reusing an email never reuses its old namespace. Legacy accounts keep their
 * original namespace until deletion; no file/key migration is required.
 */
export function ownerIdForEmail(email: string, accountId?: string): string {
  return crypto.createHash('sha256').update(email.trim().toLowerCase() + (accountId ? '\0' + accountId : '')).digest('hex');
}

/**
 * Sign JWT using native Node.js crypto (HS256)
 */
export function signJwt(payload: Record<string, any>, secret: string): string {
  const header = { alg: 'HS256', typ: 'JWT' };
  const now = Math.floor(Date.now() / 1000);
  const body = { ...payload, iat: now, exp: now + 12 * 60 * 60 };
  const encodedHeader = Buffer.from(JSON.stringify(header)).toString('base64url');
  const encodedPayload = Buffer.from(JSON.stringify(body)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', secret)
    .update(`${encodedHeader}.${encodedPayload}`)
    .digest('base64url');
  return `${encodedHeader}.${encodedPayload}.${signature}`;
}

/**
 * Verify and decode JWT token using HS256 HMAC
 */
export function verifyJwt(token: string, secret: string): { email?: string; [key: string]: any } | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, signatureB64] = parts;
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    if (header.alg !== 'HS256' || header.typ !== 'JWT') return null;
    if (!headerB64 || !payloadB64 || !signatureB64) return null;

    const expected = crypto
      .createHmac('sha256', secret)
      .update(`${headerB64}.${payloadB64}`)
      .digest();
    const provided = Buffer.from(signatureB64, 'base64url');
    if (
      provided.length !== expected.length ||
      !crypto.timingSafeEqual(provided, expected)
    ) {
      return null;
    }

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp * 1000 <= Date.now() || typeof payload.email !== 'string') {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

const sessionDb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

/** Legacy accounts and tokens start at version zero. Never cache this lookup. */
export async function verifyAccountSession(token: string, secret: string) {
  const user = verifyJwt(token, secret);
  if (!user?.email) return null;
  const version = user.sessionVersion ?? 0;
  if (!Number.isSafeInteger(version) || version < 0) return null;
  try {
    const { Item } = await sessionDb.send(new GetCommand({
      TableName: process.env.USERS_TABLE, Key: { email: user.email },
      ConsistentRead: true, ProjectionExpression: 'sessionVersion, deletionState, accountId',
    }));
    if (!Item || Item.deletionState || (Item.accountId ?? null) !== (user.accountId ?? null) || (Item.sessionVersion ?? 0) !== version) return null;
    return user;
  } catch {
    // Fail closed on unavailable storage or missing IAM permissions.
    return null;
  }
}
