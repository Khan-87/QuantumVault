import { createHash } from 'crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand, UpdateCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { authenticatorUri, backupCodeDigest, createAuthenticatorSecret, createBackupCodes } from './authenticator-codes';
import { encryptTotpSecret, decryptTotpSecret, verifyTotp } from './totp';
import { newSigninChallengeId, signinChallengeKey } from './signin-verification';
import { accountFingerprint, VerificationError } from './two-step-email';

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const now = () => Math.floor(Date.now()/1000);
const binding = (account: Record<string, any>) => String(account.accountId || account.email || '');
const sessionDigest = (token: string) => createHash('sha256').update(token).digest('hex');
function encryptionMaster(): string {
  const key = process.env.TOTP_MASTER_KEY;
  if (!key || Buffer.byteLength(key) < 32) throw new Error('Authenticator encryption key is unavailable');
  return key;
}

/** Caller must verify the active session and the current password first. */
export async function beginAuthenticatorEnrollment(account: Record<string, any>, token: string) {
  const master=encryptionMaster();
  if (!token || !binding(account) || account.deletionState || account.totpEnabled) throw new VerificationError(409,'Authenticator setup is unavailable.');
  const secret=createAuthenticatorSecret(), codes=createBackupCodes(), id=newSigninChallengeId();
  try {
    await db.send(new PutCommand({TableName:process.env.VERIFICATION_TABLE,Item:{
      id:signinChallengeKey(id), purpose:'enroll-totp', email:account.email,
      fingerprint:accountFingerprint(account), sessionBinding:sessionDigest(token),
      secret:encryptTotpSecret(secret,master,binding(account)),
      backupHashes:codes.map(code=>backupCodeDigest(master,binding(account),code)),
      attempts:0, expiresAt:now()+600,
    },ConditionExpression:'attribute_not_exists(id)'}));
    return {challengeId:id, provisioningUri:authenticatorUri(account.email,secret), backupCodes:codes, expiresIn:600};
  } finally {secret.fill(0);}
}

/** Atomic transaction both consumes the enrollment and activates the verified secret. */
export async function confirmAuthenticatorEnrollment(account: Record<string, any>, token: string, id: string, code: string) {
  const master=encryptionMaster();
  if (!token || typeof id !== 'string' || !/^[\w-]{43}$/.test(id) || typeof code !== 'string' || !/^\d{6}$/.test(code))
    throw new VerificationError(400,'Enter the six-digit authenticator code.');
  const key={id:signinChallengeKey(id)};
  try {
    const {Attributes: pending}=await db.send(new UpdateCommand({TableName:process.env.VERIFICATION_TABLE,Key:key,
      UpdateExpression:'ADD attempts :one',ConditionExpression:'purpose = :purpose AND expiresAt > :now AND attempts < :limit',
      ExpressionAttributeValues:{':one':1,':purpose':'enroll-totp',':now':now(),':limit':5},ReturnValues:'ALL_NEW'}));
    if (!pending || pending.email !== account.email || pending.fingerprint !== accountFingerprint(account) || pending.sessionBinding !== sessionDigest(token) || account.totpEnabled)
      throw new VerificationError(409,'Account settings changed. Start setup again.');
    const secret=decryptTotpSecret(pending.secret,master,binding(account));
    let counter: number | null;
    try {counter=verifyTotp(secret,code,-1);} finally {secret.fill(0);}
    if (counter === null) throw new VerificationError(400,'Incorrect authenticator code.');
    if (!Array.isArray(pending.backupHashes) || pending.backupHashes.length !== 10 || pending.backupHashes.some((v:unknown)=>typeof v !== 'string' || !/^[a-f0-9]{64}$/.test(v)))
      throw new Error('Invalid enrollment backup codes');
    const accountIdCondition=account.accountId === undefined ? 'attribute_not_exists(accountId)' : 'accountId = :accountId';
    const versionCondition=account.sessionVersion === undefined ? 'attribute_not_exists(sessionVersion)' : 'sessionVersion = :version';
    const emailFactorCondition=account.emailTwoFactor === undefined ? 'attribute_not_exists(emailTwoFactor)' : 'emailTwoFactor = :emailFactor';
    await db.send(new TransactWriteCommand({TransactItems:[
      {Delete:{TableName:process.env.VERIFICATION_TABLE,Key:key,ConditionExpression:'purpose = :purpose AND secret = :secret AND expiresAt > :now AND attempts <= :limit',ExpressionAttributeValues:{':purpose':'enroll-totp',':secret':pending.secret,':now':now(),':limit':5}}},
      {Update:{TableName:process.env.USERS_TABLE,Key:{email:account.email},
        UpdateExpression:'SET totpEnabled = :enabled, totpSecret = :secret, totpLastCounter = :counter, totpBackupHashes = :hashes ADD sessionVersion :one',
        ConditionExpression:`attribute_exists(email) AND attribute_not_exists(deletionState) AND passwordHash = :password AND (attribute_not_exists(totpEnabled) OR totpEnabled = :disabled) AND ${accountIdCondition} AND ${versionCondition} AND ${emailFactorCondition}`,
        ExpressionAttributeValues:{':enabled':true,':disabled':false,':secret':pending.secret,':counter':counter,':hashes':pending.backupHashes,':one':1,':password':account.passwordHash,
          ...(account.accountId === undefined?{}:{':accountId':account.accountId}),...(account.sessionVersion === undefined?{}:{':version':account.sessionVersion}),...(account.emailTwoFactor === undefined?{}:{':emailFactor':account.emailTwoFactor})}}},
    ]}));
  } catch (error:any) {
    if (['ConditionalCheckFailedException','TransactionCanceledException'].includes(error?.name)) throw new VerificationError(409,'Setup expired or account settings changed. Start again.');
    throw error;
  }
}
