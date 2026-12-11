import { createHash, createHmac } from 'crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand, PutCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { SSMClient, GetParameterCommand } from '@aws-sdk/client-ssm';
import nodemailer from 'nodemailer';
import { newSigninChallengeId, newSigninEmailCode, signinChallengeKey, signinEmailDigest, matchesSigninEmailDigest } from './signin-verification';
import { CODE_LIFETIME_SECONDS, MAX_ATTEMPTS } from './verification-utils';
import { verifyAuthenticatorProof } from './authenticator-verification';
import { authenticatorTransactionUpdate } from './authenticator-transaction';

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const ssm = new SSMClient({});
const now = () => Math.floor(Date.now() / 1000);
export class VerificationError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export type ChallengePurpose = 'signin' | 'enable-email' | 'disable-email';
export const accountFingerprint = (account: Record<string, any>) => createHmac('sha256', process.env.JWT_SECRET!)
  .update(JSON.stringify([account.email, account.accountId ?? null, account.passwordHash, account.sessionVersion ?? 0, account.emailTwoFactor === true, account.totpEnabled === true])).digest('hex');

/** Fixed-window budgets are shared by all challenges, including retries and resends. */
export async function limitAuthentication(key: string, limit = 30, seconds = 3600) {
  const timestamp = now();
  const id = createHash('sha256').update(key).digest('hex');
  try {
    await db.send(new UpdateCommand({ TableName: process.env.VERIFICATION_TABLE,
      Key: { id: `auth-rate#${id}#${seconds}#${Math.floor(timestamp / seconds)}` },
      UpdateExpression: 'SET expiresAt = :ttl ADD requests :one',
      ConditionExpression: 'attribute_not_exists(requests) OR requests < :limit',
      ExpressionAttributeValues: { ':ttl': timestamp + seconds * 2, ':one': 1, ':limit': limit } }));
  } catch (error: any) {
    if (error?.name === 'ConditionalCheckFailedException') throw new VerificationError(429, 'Too many attempts. Please try again later.');
    throw error;
  }
}

export async function issueEmailChallenge(account: Record<string, any>, purpose: ChallengePurpose, sessionToken?: string) {
  if (account.deletionState) throw new VerificationError(403, 'This authentication method is not available.');
  await limitAuthentication(`send:${account.email}`, 1, 60);
  await limitAuthentication(`mail:${account.email}`, 10);
  const challengeId = newSigninChallengeId();
  const code = newSigninEmailCode();
  const fingerprint = accountFingerprint(account);
  await db.send(new PutCommand({ TableName: process.env.VERIFICATION_TABLE,
    Item: { id: signinChallengeKey(challengeId), email: account.email, purpose, fingerprint,
      codeHash: signinEmailDigest(process.env.JWT_SECRET!, challengeId, fingerprint, code),
      ...(sessionToken ? {sessionBinding: createHash('sha256').update(sessionToken).digest('hex')} : {}),
      emailRequired: true, authenticatorRequired: purpose === 'signin' && account.totpEnabled === true,
      attempts: 0, expiresAt: now() + CODE_LIFETIME_SECONDS },
    ConditionExpression: 'attribute_not_exists(id)' }));
  const sender = process.env.VERIFICATION_SENDER;
  const parameter = await ssm.send(new GetParameterCommand({ Name: process.env.GMAIL_PASSWORD_PARAMETER, WithDecryption: true }));
  if (!sender || !parameter.Parameter?.Value) throw new Error('Email configuration unavailable');
  const transport = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true,
    auth: { user: sender, pass: parameter.Parameter.Value }, connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 7000 });
  const action = purpose === 'signin' ? 'sign in' : purpose === 'enable-email' ? 'enable email verification for sign-in' : 'turn off email verification for sign-in';
  await transport.sendMail({ from: `QuantumVault <${sender}>`, to: account.email,
    subject: 'QuantumVault verification code',
    text: `Your QuantumVault verification code is:\n\n${code}\n\nEnter it in QuantumVault to ${action}. It expires in 10 minutes.\n\nIf you did not request this, do not share the code and secure your account.` });
  return { requiresTwoFactor: true as const, challengeId, expiresIn: CODE_LIFETIME_SECONDS, emailRequired: true, authenticatorRequired: purpose === 'signin' && account.totpEnabled === true };
}

export async function issueAuthenticatorChallenge(account: Record<string, any>) {
  if (account.deletionState || !account.totpEnabled || account.emailTwoFactor) throw new VerificationError(403, 'Authenticator verification is unavailable.');
  const challengeId = newSigninChallengeId(), code = newSigninEmailCode();
  const fingerprint = accountFingerprint(account);
  await db.send(new PutCommand({ TableName: process.env.VERIFICATION_TABLE,
    Item: { id: signinChallengeKey(challengeId), email: account.email, purpose: 'signin', fingerprint,
      codeHash: signinEmailDigest(process.env.JWT_SECRET!, challengeId, fingerprint, code),
      emailRequired: false, authenticatorRequired: true, attempts: 0, expiresAt: now() + CODE_LIFETIME_SECONDS },
    ConditionExpression: 'attribute_not_exists(id)' }));
  return {requiresTwoFactor: true as const, challengeId, expiresIn: CODE_LIFETIME_SECONDS, emailRequired: false, authenticatorRequired: true};
}

function accountCondition(account: Record<string, any>) {
  return {
    ConditionExpression: 'attribute_exists(email) AND attribute_not_exists(deletionState) AND passwordHash = :password AND ' +
      (account.accountId === undefined ? 'attribute_not_exists(accountId)' : 'accountId = :account') + ' AND ' +
      (account.sessionVersion === undefined ? 'attribute_not_exists(sessionVersion)' : 'sessionVersion = :version') + ' AND ' +
      (account.emailTwoFactor === undefined ? 'attribute_not_exists(emailTwoFactor)' : 'emailTwoFactor = :enabled') + ' AND ' +
      (account.totpEnabled === undefined ? 'attribute_not_exists(totpEnabled)' : 'totpEnabled = :totp'),
    ExpressionAttributeValues: { ':password': account.passwordHash,
      ...(account.accountId === undefined ? {} : { ':account': account.accountId }),
      ...(account.sessionVersion === undefined ? {} : { ':version': account.sessionVersion }),
      ...(account.emailTwoFactor === undefined ? {} : { ':enabled': account.emailTwoFactor }),
      ...(account.totpEnabled === undefined ? {} : { ':totp': account.totpEnabled }) },
  };
}

/** Consume the code and check/update its account in ONE transaction. */
export async function completeEmailChallenge(challengeId: string, code: string, expectedPurpose: ChallengePurpose, sessionEmail?: string, sessionToken?: string, authenticatorCode?: string) {
  if (typeof challengeId !== 'string' || !/^[\w-]{43}$/.test(challengeId) || typeof code !== 'string')
    throw new VerificationError(400, 'Enter the 8-digit verification code.');
  const key = { id: signinChallengeKey(challengeId) };
  try {
    const { Attributes: challenge } = await db.send(new UpdateCommand({ TableName: process.env.VERIFICATION_TABLE, Key: key,
      UpdateExpression: 'ADD attempts :one',
      ConditionExpression: 'attribute_exists(codeHash) AND expiresAt > :now AND attempts < :limit AND purpose = :purpose',
      ExpressionAttributeValues: { ':one': 1, ':now': now(), ':limit': MAX_ATTEMPTS, ':purpose': expectedPurpose }, ReturnValues: 'ALL_NEW' }));
    if (!challenge || (sessionEmail && challenge.email !== sessionEmail)) throw new VerificationError(400, 'Invalid verification request.');
    if (expectedPurpose !== 'signin' && (!sessionToken || challenge.sessionBinding !== createHash('sha256').update(sessionToken).digest('hex')))
      throw new VerificationError(400, 'This code belongs to a different session. Start again.');
    const needsEmail = challenge.emailRequired !== false;
    if (needsEmail && !/^\d{8}$/.test(code)) throw new VerificationError(400, 'Enter the 8-digit verification code.');
    const digest = needsEmail ? signinEmailDigest(process.env.JWT_SECRET!, challengeId, challenge.fingerprint, code) : challenge.codeHash;
    if (needsEmail && !matchesSigninEmailDigest(challenge.codeHash, digest)) throw new VerificationError(400, 'Incorrect verification code.');
    const { Item: account } = await db.send(new GetCommand({ TableName: process.env.USERS_TABLE, Key: { email: challenge.email }, ConsistentRead: true }));
    if (!account || account.deletionState || accountFingerprint(account) !== challenge.fingerprint)
      throw new VerificationError(409, 'Account settings changed. Please sign in again.');
    const needsAuthenticator = expectedPurpose === 'signin' && account.totpEnabled === true;
    if (expectedPurpose === 'signin' && Boolean(challenge.authenticatorRequired) !== needsAuthenticator)
      throw new VerificationError(409, 'Account settings changed. Please sign in again.');
    const proof = needsAuthenticator ? verifyAuthenticatorProof(account, process.env.TOTP_MASTER_KEY || '', authenticatorCode || '') : null;
    if (needsAuthenticator && !proof) throw new VerificationError(400, 'Incorrect authenticator or backup code.');
    const condition = accountCondition(account);
    const target = { TableName: process.env.USERS_TABLE, Key: { email: account.email }, ...condition };
    await db.send(new TransactWriteCommand({ TransactItems: [
      { Delete: { TableName: process.env.VERIFICATION_TABLE, Key: key,
        ConditionExpression: 'codeHash = :hash AND expiresAt > :now AND attempts <= :limit',
        ExpressionAttributeValues: { ':hash': digest, ':now': now(), ':limit': MAX_ATTEMPTS } } },
      expectedPurpose === 'signin' ? (proof ? {Update: {...target, ...authenticatorTransactionUpdate(account, proof, condition)}} : { ConditionCheck: target }) : { Update: { ...target,
        UpdateExpression: 'SET emailTwoFactor = :next ADD sessionVersion :one',
        ExpressionAttributeValues: { ...condition.ExpressionAttributeValues, ':next': expectedPurpose === 'enable-email', ':one': 1 } } },
    ] }));
    return account;
  } catch (error: any) {
    if (['ConditionalCheckFailedException', 'TransactionCanceledException'].includes(error?.name))
      throw new VerificationError(400, 'Code expired, already used, or too many attempts. Start again.');
    throw error;
  }
}
