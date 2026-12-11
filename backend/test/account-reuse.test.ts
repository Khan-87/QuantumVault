import {mockClient} from 'aws-sdk-client-mock';
import {DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand} from '@aws-sdk/lib-dynamodb';
import {ownerIdForEmail,signJwt} from '../lambdas/auth-utils';
import {handler as vaultState} from '../lambdas/vault-state';
import {handler as listFiles} from '../lambdas/list-files';
import {handler as download} from '../lambdas/get-download-url';
import {handler as shareFile} from '../lambdas/sharing';
import {handler as shareFolder} from '../lambdas/folder-sharing';
const db=mockClient(DynamoDBDocumentClient);
const email='owner@example.com', accountId='replacement-account', recipient='other@example.com';
const token=signJwt({email,accountId,sessionVersion:0},process.env.JWT_SECRET!);
const call=(handler:any,event:object={},sessionToken=token)=>handler({headers:{Authorization:`Bearer ${sessionToken}`},...event},{},()=>{});
beforeEach(()=>{
 db.reset();process.env.SHARES_TABLE='shares';process.env.FOLDER_SHARES_TABLE='folders';
 db.on(GetCommand).resolves({});db.on(QueryCommand).resolves({Items:[]});db.on(TransactWriteCommand).resolves({});
 db.on(GetCommand,{ProjectionExpression:'sessionVersion, deletionState, accountId'}).resolves({Item:{accountId,sessionVersion:0}});
});
test('a replacement account lists only its new storage namespace',async()=>{
 expect((await call(listFiles)).statusCode).toBe(200);
 expect(db.commandCalls(QueryCommand)[0].args[0].input.ExpressionAttributeValues?.[':ownerID']).toBe(ownerIdForEmail(email,accountId));
 expect(ownerIdForEmail(email,accountId)).not.toBe(ownerIdForEmail(email));
});
test('a pagination cursor from the old account cannot enter its file namespace',async()=>{
 const cursor=Buffer.from(JSON.stringify({fileId:'old',ownerID:ownerIdForEmail(email)})).toString('base64url');
 expect((await call(listFiles,{queryStringParameters:{cursor}})).statusCode).toBe(400);
 expect(db.commandCalls(QueryCommand)).toHaveLength(0);
});
test('a replacement account cannot download an old account file by guessing its ID',async()=>{
 db.on(GetCommand,{TableName:process.env.FILES_TABLE}).resolves({Item:{fileId:'old',ownerID:ownerIdForEmail(email),fileStatus:'uploaded',s3CiphertextKey:'old-object'}});
 expect((await call(download,{pathParameters:{fileId:'old'}})).statusCode).toBe(403);
});
test('fresh file shares pin the recipient identity as well as their encryption key',async()=>{
 db.on(GetCommand,{TableName:process.env.FILES_TABLE}).resolves({Item:{fileId:'new',ownerID:ownerIdForEmail(email,accountId),fileStatus:'uploaded'}});
 db.on(GetCommand,{TableName:process.env.USERS_TABLE,Key:{email:recipient}}).resolves({Item:{accountId:'recipient-generation',kyberPublicKey:'key'}});
 const response=await call(shareFile,{resource:'/files/{fileId}/shares',httpMethod:'POST',pathParameters:{fileId:'new'},body:JSON.stringify({email:recipient,permission:'view',recipientPublicKey:'key',wrappedKey:Buffer.alloc(1128).toString('base64')})});
 expect(response.statusCode).toBe(200);
 const checks=db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems!.flatMap(x=>x.ConditionCheck?[x.ConditionCheck]:[]);
 expect(checks.find(x=>x.Key?.email===recipient)?.ExpressionAttributeValues?.[':recipientAccountId']).toBe('recipient-generation');
 expect(checks.find(x=>x.Key?.email===email)?.ExpressionAttributeValues?.[':qvAccountId']).toBe(accountId);
});
test('shared files from a newly registered owner resolve the new owner namespace',async()=>{
 const ownerEmail='other-owner@example.com',newOwnerId='new-owner';
 db.on(QueryCommand).resolves({Items:[{fileId:'new',recipient:email}]});
 db.on(GetCommand,{TableName:'shares'}).resolves({Item:{fileId:'new',ownerEmail,permission:'view',wrappedKey:'recipient-envelope'}});
 db.on(GetCommand,{TableName:process.env.FILES_TABLE}).resolves({Item:{ownerID:ownerIdForEmail(ownerEmail,newOwnerId),fileStatus:'uploaded'}});
 db.on(GetCommand,{TableName:process.env.USERS_TABLE,Key:{email:ownerEmail}}).resolves({Item:{accountId:newOwnerId}});
 const response=await call(shareFile,{resource:'/shares/received',httpMethod:'GET'});
 expect(JSON.parse(response.body).shares).toHaveLength(1);
});
test('stale received shares cannot attach old owner files to a replacement owner',async()=>{
 const ownerEmail='other-owner@example.com';
 db.on(QueryCommand).resolves({Items:[{fileId:'old',recipient:email}]});
 db.on(GetCommand,{TableName:'shares'}).resolves({Item:{fileId:'old',ownerEmail,permission:'view',wrappedKey:'old-envelope'}});
 db.on(GetCommand,{TableName:process.env.FILES_TABLE}).resolves({Item:{ownerID:ownerIdForEmail(ownerEmail),fileStatus:'uploaded'}});
 db.on(GetCommand,{TableName:process.env.USERS_TABLE,Key:{email:ownerEmail}}).resolves({Item:{accountId:'replacement-owner'}});
 const response=await call(shareFile,{resource:'/shares/received',httpMethod:'GET'});
 expect(JSON.parse(response.body).shares).toEqual([]);
});
test('folder access lists are isolated between account lifetimes',async()=>{
 const folderId='c83774ac-3b55-4a14-98ab-94bde45a21c0';
 expect((await call(shareFolder,{httpMethod:'GET',pathParameters:{folderId}})).statusCode).toBe(200);
 expect(db.commandCalls(QueryCommand)[0].args[0].input.ExpressionAttributeValues?.[':shareId']).toBe(`${ownerIdForEmail(email,accountId)}:${folderId}`);
});

test('new accounts cannot import a deleted account browser cache',async()=>{
 const response=await call(vaultState,{httpMethod:'GET'});
 expect(response.statusCode).toBe(200);
 expect(JSON.parse(response.body)).toMatchObject({encryptedState:null,revision:0,legacyMigrationAllowed:false});
});
