import { APIGatewayProxyHandler } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { SSMClient, GetParameterCommand } from '@aws-sdk/client-ssm';
import nodemailer from 'nodemailer';
import { createHash, createHmac, randomInt } from 'crypto';
import { CORS_HEADERS, verifyAccountSession } from './auth-utils';
import * as bcrypt from 'bcryptjs';
import { challengeKey, codeDigest, CODE_LIFETIME_SECONDS, normalizeEmail, RESEND_SECONDS, validEmail, passwordChangeKey, passwordChangeDigest, passwordRecoveryKey, passwordRecoveryDigest, accountDeletionKey, accountDeletionDigest } from './verification-utils';

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const ssm = new SSMClient({});
const reply = (statusCode: number, body: object) => ({ statusCode, headers: CORS_HEADERS, body: JSON.stringify(body) });
const accepted = () => reply(200, { message: 'If this address can be used, a verification code will be sent.' });

export const handler: APIGatewayProxyHandler = async event => {
  try {
    const data = JSON.parse(event.body || '{}');
    const passwordChange = data.purpose === 'change-password';
    const passwordRecovery = data.purpose === 'recover-password';
    const accountDeletion = data.purpose === 'delete-account';
    const token = (event.headers?.Authorization || event.headers?.authorization || '').replace(/^Bearer /, '');
    const session = passwordChange || accountDeletion ? await verifyAccountSession(token, process.env.JWT_SECRET || '') : null;
    if ((passwordChange || accountDeletion) && !session?.email) return reply(401, {error: 'Please sign in again.'});
    const email = normalizeEmail(passwordChange || accountDeletion ? session?.email : data.email);
    if (!validEmail(email)) return reply(400, { error: 'Enter a valid email address.' });
    const ip = event.requestContext?.identity?.sourceIp;
    if (!ip) return reply(400, { error: 'Unable to request a code. Please try again.' });
    const now = Math.floor(Date.now() / 1000);
    const table = process.env.VERIFICATION_TABLE;
    const secret = process.env.JWT_SECRET;
    const sender = process.env.VERIFICATION_SENDER;
    const passwordParameter = process.env.GMAIL_PASSWORD_PARAMETER;
    if (!table || !secret || !sender || !passwordParameter) throw new Error('Verification service is not configured');
    // Per-IP hourly limit remains effective even when many email addresses are used.
    const ipHash = createHash('sha256').update(ip).digest('hex');
    try {
      await db.send(new UpdateCommand({TableName: table, Key: {id: `rate#${ipHash}#${Math.floor(now / 3600)}`},
        UpdateExpression: 'SET expiresAt = :ttl ADD requests :one',
        ConditionExpression: 'attribute_not_exists(requests) OR requests < :limit',
        ExpressionAttributeValues: {':ttl': now + 7200, ':one': 1, ':limit': 20}}));
    } catch (error: any) {
      if (error?.name === 'ConditionalCheckFailedException') return reply(429, {error: 'Too many requests. Please try again later.'});
      throw error;
    }
    const existing = await db.send(new GetCommand({TableName: process.env.USERS_TABLE, Key: {email}, ConsistentRead: true, ProjectionExpression: 'email, recoveryBackup, deletionState'}));
    let deletionPassword: string | undefined;
    if (passwordChange || accountDeletion) {
      if (typeof data.currentAuthHash !== 'string' || !/^[a-f0-9]{64}$/i.test(data.currentAuthHash)) return reply(400, {error: 'Invalid current password.'});
      const account = await db.send(new GetCommand({TableName: process.env.USERS_TABLE, Key: {email}, ConsistentRead: true}));
      if (!account.Item || !await bcrypt.compare(data.currentAuthHash, account.Item.passwordHash)) return reply(401, {error: 'Current password is incorrect.'});
      if (accountDeletion) deletionPassword = createHmac('sha256', secret).update(account.Item.passwordHash).digest('hex');
    } else if (passwordRecovery) {
      if (existing.Item?.deletionState || !existing.Item?.recoveryBackup) return accepted();
    } else if (existing.Item) return reply(409, {error: 'Email already exists.'});
    const code = randomInt(0, 100000000).toString().padStart(8, '0');
    try {
      await db.send(new UpdateCommand({TableName: table, Key: {id: accountDeletion ? accountDeletionKey(email) : passwordChange ? passwordChangeKey(email) : passwordRecovery ? passwordRecoveryKey(email) : challengeKey(email)},
        UpdateExpression: 'SET codeHash = :hash, expiresAt = :expiry, resendAt = :resend, attempts = :zero' + (accountDeletion ? ', deletionPassword = :password REMOVE verifiedAt, verifiedSession' : ''),
        ConditionExpression: 'attribute_not_exists(resendAt) OR resendAt <= :now',
        ExpressionAttributeValues: {':hash': accountDeletion ? accountDeletionDigest(email, code, secret, token) : passwordChange ? passwordChangeDigest(email, code, secret, token) : passwordRecovery ? passwordRecoveryDigest(email, code, secret) : codeDigest(email, code, secret), ':expiry': now + CODE_LIFETIME_SECONDS, ':resend': now + RESEND_SECONDS, ':zero': 0, ':now': now, ...(accountDeletion ? {':password': deletionPassword} : {})}}));
    } catch (error: any) {
      if (error?.name === 'ConditionalCheckFailedException') return passwordRecovery ? accepted() : reply(429, {error: 'Please wait a minute before requesting another code.'});
      throw error;
    }
    const parameter = await ssm.send(new GetParameterCommand({Name: passwordParameter, WithDecryption: true}));
    const password = parameter.Parameter?.Value;
    if (!password) throw new Error('Gmail credentials are unavailable');
    const transport = nodemailer.createTransport({
      host: 'smtp.gmail.com', port: 465, secure: true,
      auth: {user: sender, pass: password},
      connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 7000,
    });
    await transport.sendMail({
      from: `QuantumVault <${sender}>`, to: email,
      subject: accountDeletion ? 'QuantumVault account deletion verification code' : passwordChange ? 'QuantumVault password change verification code' : passwordRecovery ? 'QuantumVault password recovery code' : 'Quantum Vault Verfication Code',
      text: accountDeletion ? `Your QuantumVault account deletion verification code is:\n\n${code}\n\nEnter this code in QuantumVault to verify your request. The code expires after 10 minutes.\n\nIf you did not request account deletion, ignore this email and secure your account.\n\n— The QuantumVault team` : passwordRecovery ? `Your QuantumVault password recovery code is:\n\n${code}\n\nIt expires in 10 minutes. You will also need your recovery key. If you did not request this, ignore this email.` : passwordChange ? `Your QuantumVault password change verification code is:\n\n${code}\n\nIt expires in 10 minutes. If you did not request this change, ignore this email and secure your account.` : `Your QuantumVault verification code is:\n\n${code}\n\nEnter this code on the QuantumVault verification screen to create your account. The code expires after 10 minutes.\n\nIf you did not try to create a QuantumVault account, you can safely ignore this email.\n\n— The QuantumVault team`,
    });
    return accepted();
  } catch (error: any) {
    if (error instanceof SyntaxError) return reply(400, {error: 'Invalid request.'});
    console.error('Verification email could not be sent', error?.name || 'UnknownError');
    return reply(503, {error: 'Could not send a verification code. Please try again later.'});
  }
};
