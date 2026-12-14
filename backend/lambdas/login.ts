import { APIGatewayProxyHandler } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';
import * as bcrypt from 'bcryptjs';
import { CORS_HEADERS, signJwt, verifyAccountSession } from './auth-utils';
import { normalizeEmail, validEmail } from './verification-utils';
import { completeEmailChallenge, issueAuthenticatorChallenge, issueEmailChallenge, limitAuthentication, VerificationError } from './two-step-email';

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const reply = (statusCode: number, body: object) => ({ statusCode, headers: CORS_HEADERS, body: JSON.stringify(body) });
function sessionResponse(user: Record<string, any>, token?: string) {
  return reply(200, {
    token: token || signJwt({ email: user.email, ...(user.accountId ? { accountId: user.accountId } : {}), sessionVersion: user.sessionVersion ?? 0 }, process.env.JWT_SECRET!),
    email: user.email, kyberPublicKey: user.kyberPublicKey || '',
    encryptedPrivateKey: user.encryptedPrivateKey || '', privateKeyNonce: user.privateKeyNonce || '',
  });
}
export const handler: APIGatewayProxyHandler = async event => {
  try {
    const data = JSON.parse(event.body || '{}');
    const ip = event.requestContext?.identity?.sourceIp;
    if (!ip) return reply(400, { error: 'Unable to verify this request.' });
    await limitAuthentication(`signin-ip:${ip}`, 100);
    if (data.action === 'verify') {
      return sessionResponse(await completeEmailChallenge(data.challengeId, data.code || '', 'signin', undefined, undefined, data.authenticatorCode));
    }
    const email = normalizeEmail(data.email);
    if (!validEmail(email) || typeof data.authHash !== 'string' || !/^[a-f0-9]{64}$/i.test(data.authHash))
      return reply(400, { error: 'Invalid email or password' });
    // Keep guessing budgets scoped to the source as well as the account.
    // Otherwise an unauthenticated caller can lock every other IP out of an account.
    await limitAuthentication(`signin-account-ip:${JSON.stringify([email, ip])}`);
    const { Item: user } = await db.send(new GetCommand({ TableName: process.env.USERS_TABLE, Key: { email }, ConsistentRead: true }));
    if (!user || user.deletionState || !await bcrypt.compare(data.authHash, user.passwordHash))
      return reply(401, { error: 'Invalid email or password' });
    // Reauthentication may reuse an already fully authenticated session, never extend it.
    if (data.action === 'reauthenticate') {
      const token = (event.headers?.Authorization || event.headers?.authorization || '').replace(/^Bearer /, '');
      const session = await verifyAccountSession(token, process.env.JWT_SECRET!);
      if (!session || session.email !== email || (session.accountId ?? null) !== (user.accountId ?? null) || (session.sessionVersion ?? 0) !== (user.sessionVersion ?? 0))
        return reply(401, { error: 'Please sign in again.' });
      return sessionResponse(user, token);
    }
    if (user.totpEnabled && (!process.env.TOTP_MASTER_KEY || Buffer.byteLength(process.env.TOTP_MASTER_KEY) < 32)) return reply(403, { error: 'Authenticator verification is unavailable.' });
    if (user.totpEnabled && !user.emailTwoFactor) return reply(200, await issueAuthenticatorChallenge({ ...user, email }));
    if (user.emailTwoFactor) return reply(200, await issueEmailChallenge({ ...user, email }, 'signin'));
    return sessionResponse({ ...user, email });
  } catch (error: any) {
    if (error instanceof VerificationError) return reply(error.status, { error: error.message });
    if (error instanceof SyntaxError) return reply(400, { error: 'Invalid request.' });
    console.error('Sign-in failed', { errorName: error?.name || 'UnknownError' });
    return reply(503, { error: 'Could not sign in. Please try again.' });
  }
};
