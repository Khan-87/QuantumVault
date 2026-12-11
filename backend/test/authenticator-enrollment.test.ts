import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, PutCommand, UpdateCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { beginAuthenticatorEnrollment, confirmAuthenticatorEnrollment } from '../lambdas/authenticator-enrollment';
import { totp } from '../lambdas/totp';
const db=mockClient(DynamoDBDocumentClient);
const account={email:'user@example.com',accountId:'account-1',passwordHash:'hash',sessionVersion:0};
const token='session-token';
let pending: Record<string,any>;
beforeEach(()=>{
 process.env.TOTP_MASTER_KEY='a-secure-test-key-with-32-bytes-minimum'; db.reset();
 db.on(PutCommand).callsFake(input=>{pending=input.Item as any;return {};});
 db.on(UpdateCommand).callsFake(()=>({Attributes:{...pending,attempts:1}}));
 db.on(TransactWriteCommand).resolves({});
});
function decodeBase32(value:string) {
 let bits=0, buffer=0; const result:number[]=[];
 for(const c of value){buffer=(buffer<<5)|'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c);bits+=5;if(bits>=8){bits-=8;result.push((buffer>>>bits)&255);buffer &= (1<<bits)-1;}}
 return Buffer.from(result);
}
it('only stores encrypted secrets and hashed backups before user confirms setup',async()=>{
 const result=await beginAuthenticatorEnrollment(account,token);
 const secret=new URL(result.provisioningUri).searchParams.get('secret')!;
 expect(pending.secret).not.toContain(secret); expect(JSON.stringify(pending)).not.toContain(result.backupCodes[0]);
 expect(pending.backupHashes).toHaveLength(10);
 expect(db.commandCalls(TransactWriteCommand)).toHaveLength(0);
 const code=totp(decodeBase32(secret),Math.floor(Date.now()/30000));
 await confirmAuthenticatorEnrollment(account,token,result.challengeId,code);
 const tx=db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems!;
 expect(tx[0].Delete?.ConditionExpression).toContain('expiresAt > :now');
 expect(tx[1].Update?.UpdateExpression).toContain('ADD sessionVersion :one');
 expect(tx[1].Update?.ExpressionAttributeValues?.[':hashes']).toEqual(pending.backupHashes);
});
it('rejects wrong codes, other sessions, and repeated or expired enrollment',async()=>{
 const result=await beginAuthenticatorEnrollment(account,token);
 const secret=decodeBase32(new URL(result.provisioningUri).searchParams.get('secret')!);
 const good=totp(secret,Math.floor(Date.now()/30000));
 const bad=good==='000000'?'000001':'000000';
 await expect(confirmAuthenticatorEnrollment(account,token,result.challengeId,bad)).rejects.toThrow('Incorrect');
 await expect(confirmAuthenticatorEnrollment(account,'other-session',result.challengeId,good)).rejects.toThrow('changed');
 db.on(TransactWriteCommand).rejects({name:'TransactionCanceledException'});
 await expect(confirmAuthenticatorEnrollment(account,token,result.challengeId,good)).rejects.toThrow('expired');
});
it('fails closed without an independently configured encryption master',async()=>{
 delete process.env.TOTP_MASTER_KEY;
 await expect(beginAuthenticatorEnrollment(account,token)).rejects.toThrow('unavailable');
});
