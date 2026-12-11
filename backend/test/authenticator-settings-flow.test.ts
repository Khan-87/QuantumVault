import { createHash } from 'crypto';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import * as bcrypt from 'bcryptjs';
import { signJwt } from '../lambdas/auth-utils';
import { encryptTotpSecret, totp } from '../lambdas/totp';
import { createBackupCodes, backupCodeDigest } from '../lambdas/authenticator-codes';
import { handler } from '../lambdas/two-step-settings';
const db=mockClient(DynamoDBDocumentClient), email='test@example.com', authHash='a'.repeat(64), master='a-secure-test-key-with-32-bytes-minimum', secret=Buffer.from('12345678901234567890');
let account:Record<string,any>, token:string, pending:Record<string,any>;
async function call(data:object){const result=await handler({httpMethod:'POST',headers:{authorization:`Bearer ${token}`},body:JSON.stringify(data)} as any,{} as any,()=>{});return {status:result!.statusCode,data:JSON.parse(result!.body)}}
beforeEach(async()=>{
 process.env.TOTP_MASTER_KEY=master;db.reset();account={email,accountId:'account-1',passwordHash:await bcrypt.hash(authHash,4),sessionVersion:0};token=signJwt({email,accountId:'account-1',sessionVersion:0},process.env.JWT_SECRET!);
 db.on(GetCommand).callsFake(()=>({Item:{...account}}));
 db.on(UpdateCommand).callsFake(input=>input.Key?.id?.startsWith('signin#')?{Attributes:{...pending,attempts:1}}:{});
 db.on(PutCommand).callsFake(input=>{pending=input.Item as any;return {}});db.on(TransactWriteCommand).resolves({});
});
test('enrollment requires password before revealing provisioning material',async()=>{
 expect((await call({purpose:'enable-authenticator',action:'start',authHash:'b'.repeat(64)})).status).toBe(401);
 expect(db.commandCalls(PutCommand)).toHaveLength(0);
 const result=await call({purpose:'enable-authenticator',action:'start',authHash});
 expect(result.status).toBe(200);expect(result.data.provisioningUri).toMatch(/^otpauth:/);expect(result.data.backupCodes).toHaveLength(10);
 expect(pending.sessionBinding).toBe(createHash('sha256').update(token).digest('hex'));
 expect((await call({purpose:'enable-authenticator',action:'confirm',challengeId:result.data.challengeId,code:'123456',backupSaved:false})).status).toBe(400);
});
test('disabling needs password and a valid authenticator and invalidates sessions',async()=>{
 account.totpEnabled=true;account.totpSecret=encryptTotpSecret(secret,master,account.accountId);account.totpLastCounter=-1;account.totpBackupHashes=[];
 const code=totp(secret,Math.floor(Date.now()/30000));
 expect((await call({purpose:'disable-authenticator',action:'start',authHash:'b'.repeat(64),code})).status).toBe(401);
 expect((await call({purpose:'disable-authenticator',action:'start',authHash,code:'bad'})).status).toBe(400);
 const result=await call({purpose:'disable-authenticator',action:'start',authHash,code});
 expect(result.status).toBe(200);expect(result.data.signInAgain).toBe(true);
 const updates=db.commandCalls(UpdateCommand).map(c=>c.args[0].input);
 const update=updates.find(x=>x.TableName===process.env.USERS_TABLE)!;
 expect(update.UpdateExpression).toContain('ADD sessionVersion :one');expect(update.ConditionExpression).toContain('totpLastCounter');
});
test('disable accepts a one-use backup code with a race-safe condition',async()=>{
 const code=createBackupCodes()[0];account.totpEnabled=true;account.totpSecret=encryptTotpSecret(secret,master,account.accountId);account.totpLastCounter=-1;account.totpBackupHashes=[backupCodeDigest(master,account.accountId,code)];
 const result=await call({purpose:'disable-authenticator',action:'start',authHash,code});expect(result.status).toBe(200);
 const update=db.commandCalls(UpdateCommand).map(c=>c.args[0].input).find(x=>x.TableName===process.env.USERS_TABLE)!;
 expect(update.ConditionExpression).toContain('totpBackupHashes = :qvPreviousBackup');
});
