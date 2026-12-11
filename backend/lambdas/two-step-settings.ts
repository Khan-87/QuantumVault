import { APIGatewayProxyHandler } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import * as bcrypt from 'bcryptjs';
import { beginAuthenticatorEnrollment, confirmAuthenticatorEnrollment } from './authenticator-enrollment';
import { verifyAuthenticatorProof } from './authenticator-verification';
import { authenticatorTransactionUpdate } from './authenticator-transaction';
import { CORS_HEADERS, verifyAccountSession } from './auth-utils';
import { completeEmailChallenge, issueEmailChallenge, limitAuthentication, VerificationError } from './two-step-email';
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const reply = (statusCode: number, body: object) => ({ statusCode, headers: CORS_HEADERS, body: JSON.stringify(body) });
export const handler: APIGatewayProxyHandler = async event => {
  try {
    const token = (event.headers?.Authorization || event.headers?.authorization || '').replace(/^Bearer /, '');
    const session = await verifyAccountSession(token, process.env.JWT_SECRET!);
    if (!session?.email) return reply(401, { error: 'Please sign in again.' });
    const { Item: account } = await db.send(new GetCommand({ TableName: process.env.USERS_TABLE, Key: { email: session.email }, ConsistentRead: true }));
    if (!account || account.deletionState || (account.sessionVersion ?? 0) !== (session.sessionVersion ?? 0) || (account.accountId ?? null) !== (session.accountId ?? null))
      return reply(401, { error: 'Please sign in again.' });
    if (event.httpMethod === 'GET') return reply(200, { emailEnabled: account.emailTwoFactor === true, authenticatorEnabled: account.totpEnabled === true });
    const data = JSON.parse(event.body || '{}');
    if (!['enable-email', 'disable-email', 'enable-authenticator', 'disable-authenticator'].includes(data.purpose)) return reply(400, { error: 'Invalid verification method.' });
    await limitAuthentication(`settings:${session.email}`, 20);
    if (data.purpose === 'enable-authenticator' && data.action === 'confirm') {
      if (data.backupSaved !== true) return reply(400, {error:'Save your backup codes before enabling.'});
      await confirmAuthenticatorEnrollment(account, token, data.challengeId, data.code);
      return reply(200, {success:true, signInAgain:true});
    }
    if (data.purpose === 'enable-authenticator' || data.purpose === 'disable-authenticator') {
      if (data.action !== 'start' || typeof data.authHash !== 'string' || !/^[a-f0-9]{64}$/i.test(data.authHash)) return reply(400, {error:'Enter your current password.'});
      if (!await bcrypt.compare(data.authHash, account.passwordHash)) return reply(401, {error:'Current password is incorrect.'});
      if (data.purpose === 'enable-authenticator') return reply(200, await beginAuthenticatorEnrollment(account, token));
      const proof = verifyAuthenticatorProof(account, process.env.TOTP_MASTER_KEY || '', data.code || '');
      if (!proof) return reply(400, {error:'Incorrect authenticator or backup code.'});
      const accountIdCondition = account.accountId === undefined ? 'attribute_not_exists(accountId)' : 'accountId = :accountId';
      const versionCondition = account.sessionVersion === undefined ? 'attribute_not_exists(sessionVersion)' : 'sessionVersion = :version';
      const condition = {ConditionExpression:`attribute_exists(email) AND attribute_not_exists(deletionState) AND passwordHash = :password AND totpEnabled = :enabled AND ${accountIdCondition} AND ${versionCondition}`,
        ExpressionAttributeValues:{':password':account.passwordHash,':enabled':true,...(account.accountId === undefined?{}:{':accountId':account.accountId}),...(account.sessionVersion === undefined?{}:{':version':account.sessionVersion})}};
      const update = authenticatorTransactionUpdate(account, proof, condition);
      const proofValues = {...update.ExpressionAttributeValues};
      delete proofValues[':qvCounter']; delete proofValues[':qvRemainingBackup'];
      await db.send(new UpdateCommand({TableName:process.env.USERS_TABLE,Key:{email:account.email},...update,
        UpdateExpression:'SET totpEnabled = :disabled REMOVE totpSecret, totpLastCounter, totpBackupHashes ADD sessionVersion :one',
        ExpressionAttributeValues:{...proofValues,':disabled':false,':one':1}}));
      return reply(200, {success:true,signInAgain:true});
    }
    if (data.action === 'confirm') {
      await completeEmailChallenge(data.challengeId, data.code, data.purpose, session.email, token);
      return reply(200, { success: true, signInAgain: true });
    }
    if (data.action !== 'start' || typeof data.authHash !== 'string' || !/^[a-f0-9]{64}$/i.test(data.authHash)) return reply(400, { error: 'Enter your current password.' });
    if (!await bcrypt.compare(data.authHash, account.passwordHash)) return reply(401, { error: 'Current password is incorrect.' });
    if ((data.purpose === 'enable-email') === (account.emailTwoFactor === true)) return reply(409, { error: 'This setting has already changed. Reload Settings.' });
    return reply(200, await issueEmailChallenge(account, data.purpose, token));
  } catch (error: any) {
    if (error instanceof VerificationError) return reply(error.status, { error: error.message });
    if (error?.name === 'ConditionalCheckFailedException') return reply(409, {error:'Account settings changed. Sign in again.'});
    if (error instanceof SyntaxError) return reply(400, { error: 'Invalid request.' });
    console.error('Two-step settings failed', { errorName: error?.name || 'UnknownError' });
    return reply(503, { error: 'Could not update verification settings. Please try again.' });
  }
};
