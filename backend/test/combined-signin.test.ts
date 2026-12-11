import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { SSMClient, GetParameterCommand } from '@aws-sdk/client-ssm';
import * as bcrypt from 'bcryptjs';
import { encryptTotpSecret, totp } from '../lambdas/totp';
import { createBackupCodes, backupCodeDigest } from '../lambdas/authenticator-codes';
import { handler } from '../lambdas/login';
const mail = jest.fn().mockResolvedValue({});
jest.mock('nodemailer',()=>({__esModule:true,default:{createTransport:()=>({sendMail:(...args:any[])=>mail(...args)})}}));
const db=mockClient(DynamoDBDocumentClient), ssm=mockClient(SSMClient);
const email='person@example.com', authHash='a'.repeat(64), master='a-secure-test-key-with-32-bytes-minimum', secret=Buffer.from('12345678901234567890');
let account:Record<string,any>, pending:Record<string,any>, emailCode:string;
async function call(data:object) { const result=await handler({body:JSON.stringify(data),headers:{},requestContext:{identity:{sourceIp:'192.0.2.1'}}} as any,{} as any,()=>{});return {status:result!.statusCode,data:JSON.parse(result!.body)}; }
beforeEach(async()=>{
 process.env.TOTP_MASTER_KEY=master; db.reset();ssm.reset();mail.mockClear();
 account={email,accountId:'account-1',passwordHash:await bcrypt.hash(authHash,4),sessionVersion:0,totpEnabled:true,totpSecret:encryptTotpSecret(secret,master,'account-1'),totpLastCounter:-1,totpBackupHashes:[],encryptedPrivateKey:'encrypted',privateKeyNonce:'nonce',kyberPublicKey:'public'};
 db.on(GetCommand).callsFake(()=>({Item:{...account}}));
 db.on(PutCommand).callsFake(input=>{pending=input.Item as any;return {};});
 db.on(UpdateCommand).callsFake(input=>input.Key?.id?.startsWith('signin#')?{Attributes:{...pending,attempts:1}}:{});
 db.on(TransactWriteCommand).resolves({});ssm.on(GetParameterCommand).resolves({Parameter:{Value:'test-password'}});
 mail.mockImplementation(async (m)=>{emailCode=m.text.match(/\b\d{8}\b/)[0];return {};});
});
test('authenticator-only sign-in requires valid TOTP before returning session',async()=>{
 const start=await call({email,authHash});expect(start.data).toMatchObject({emailRequired:false,authenticatorRequired:true});
 expect(start.data.token).toBeUndefined();expect(mail).not.toHaveBeenCalled();
 expect((await call({action:'verify',challengeId:start.data.challengeId,authenticatorCode:'bad'})).status).toBe(400);
 const response=await call({action:'verify',challengeId:start.data.challengeId,authenticatorCode:totp(secret,Math.floor(Date.now()/30000))});
 expect(response.status).toBe(200);expect(response.data.token).toBeTruthy();
 expect(db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems![1].Update?.UpdateExpression).toContain('totpLastCounter');
});
test('both enabled require both email and authenticator together',async()=>{
 account.emailTwoFactor=true;
 const start=await call({email,authHash});expect(start.data).toMatchObject({emailRequired:true,authenticatorRequired:true});
 const good=totp(secret,Math.floor(Date.now()/30000));
 const wrong=emailCode==='00000000'?'00000001':'00000000';
 expect((await call({action:'verify',challengeId:start.data.challengeId,code:wrong,authenticatorCode:good})).status).toBe(400);
 expect((await call({action:'verify',challengeId:start.data.challengeId,code:emailCode,authenticatorCode:'bad'})).status).toBe(400);
 expect(db.commandCalls(TransactWriteCommand)).toHaveLength(0);
 const result=await call({action:'verify',challengeId:start.data.challengeId,code:emailCode,authenticatorCode:good});
 expect(result.status).toBe(200);expect(result.data.token).toBeTruthy();
});
test('backup code is consumed transactionally and racing requests fail closed',async()=>{
 const backup=createBackupCodes()[0];account.totpBackupHashes=[backupCodeDigest(master,'account-1',backup)];
 const start=await call({email,authHash});
 db.on(TransactWriteCommand).rejects({name:'TransactionCanceledException'});
 const result=await call({action:'verify',challengeId:start.data.challengeId,authenticatorCode:backup});
 expect(result.status).toBe(400);expect(result.data.token).toBeUndefined();
 const update=db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems![1].Update!;
 expect(update.ConditionExpression).toContain('totpBackupHashes = :qvPreviousBackup');
 expect(update.ExpressionAttributeValues?.[':qvRemainingBackup']).toEqual([]);
});
