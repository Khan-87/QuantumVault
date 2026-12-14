import {mockClient} from 'aws-sdk-client-mock';
import {DynamoDBDocumentClient,GetCommand,UpdateCommand} from '@aws-sdk/lib-dynamodb';
import * as bcrypt from 'bcryptjs';
import {handler} from '../lambdas/login';
const db=mockClient(DynamoDBDocumentClient);
const email='synthetic@example.invalid',good='a'.repeat(64),bad='b'.repeat(64);
const invoke=(hash:string,ip:string)=>handler({headers:{},body:JSON.stringify({email,authHash:hash}),requestContext:{identity:{sourceIp:ip}}} as any,{} as any,()=>{}) as any;
beforeEach(async()=>{
 const counts=new Map<string,number>(); db.reset();
 db.on(GetCommand).resolves({Item:{email,passwordHash:await bcrypt.hash(good,4)}});
 db.on(UpdateCommand).callsFake(input=>{
  const key=String(input.Key.id),n=counts.get(key)||0,limit=input.ExpressionAttributeValues[':limit'];
  if(n>=limit)throw Object.assign(new Error('synthetic limit'),{name:'ConditionalCheckFailedException'});
  counts.set(key,n+1);return {};
 });
});
afterAll(()=>db.restore());
test('one IP cannot exhaust another IP account budget',async()=>{
 for(let i=0;i<30;i++)expect((await invoke(bad,'192.0.2.1')).statusCode).toBe(401);
 expect((await invoke(bad,'192.0.2.1')).statusCode).toBe(429);
 expect((await invoke(good,'192.0.2.2')).statusCode).toBe(200);
});
test('single IP cannot bypass overall limit by rotating account emails',async()=>{
 for(let i=0;i<100;i++){
  const result=await handler({headers:{},body:JSON.stringify({email:`test${i}@example.invalid`,authHash:bad}),requestContext:{identity:{sourceIp:'192.0.2.3'}}} as any,{} as any,()=>{}) as any;
  expect(result.statusCode).toBe(401);
 }
 expect((await invoke(good,'192.0.2.3')).statusCode).toBe(429);
});
