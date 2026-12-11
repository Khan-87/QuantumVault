import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, PutCommand, UpdateCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { accountWriteClient } from '../lambdas/account-write-guard';
const db = mockClient(DynamoDBDocumentClient);
const guarded = () => accountWriteClient(DynamoDBDocumentClient.from(new DynamoDBClient({})), 'a@example.com', 3);
beforeEach(() => {db.reset(); db.on(TransactWriteCommand).resolves({});});
test('adds an atomic account check to item writes', async () => {
 await guarded().send(new PutCommand({TableName:'files', Item:{fileId:'1'}}));
 const items = db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems!;
 expect(items[0].Put?.Item?.fileId).toBe('1');
 expect(items[1].ConditionCheck?.ConditionExpression).toContain('attribute_not_exists(deletionState)');
 expect(items[1].ConditionCheck?.ExpressionAttributeValues?.[':qvVersion']).toBe(3);
});
test('merges with account updates without duplicate transaction items', async () => {
 await guarded().send(new UpdateCommand({TableName:process.env.USERS_TABLE, Key:{email:'a@example.com'}, UpdateExpression:'SET storageUsed = :v', ConditionExpression:'attribute_exists(email)', ExpressionAttributeValues:{':v':2}}));
 const items = db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems!;
 expect(items).toHaveLength(1);
 expect(items[0].Update?.ConditionExpression).toContain('attribute_not_exists(deletionState)');
 expect(items[0].Update?.ExpressionAttributeValues?.[':v']).toBe(2);
});
test('does not swallow a failed account guard or replay an item write outside a transaction', async () => {
 db.on(TransactWriteCommand).rejects(Object.assign(new Error('locked'),{name:'TransactionCanceledException'}));
 await expect(guarded().send(new PutCommand({TableName:'files',Item:{fileId:'1'}}))).rejects.toThrow('locked');
 expect(db.commandCalls(PutCommand)).toHaveLength(0);
});
test('guards recipients already present as transaction conditions', async () => {
 await guarded().send(new TransactWriteCommand({TransactItems:[{ConditionCheck:{TableName:process.env.USERS_TABLE,Key:{email:'recipient@example.com'},ConditionExpression:'attribute_exists(email)'}}]}));
 expect(db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems![0].ConditionCheck?.ConditionExpression).toContain('attribute_not_exists(deletionState)');
});

test('pins writes to the original account generation even after the email is reused', async () => {
 const client=accountWriteClient(DynamoDBDocumentClient.from(new DynamoDBClient({})),'a@example.com',0,'old-generation');
 await client.send(new PutCommand({TableName:'files',Item:{fileId:'1'}}));
 const check=db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems![1].ConditionCheck!;
 expect(check.ConditionExpression).toContain('accountId = :qvAccountId');
 expect(check.ExpressionAttributeValues?.[':qvAccountId']).toBe('old-generation');
});
test('legacy writes cannot commit against a replacement account', async () => {
 await guarded().send(new PutCommand({TableName:'files',Item:{fileId:'1'}}));
 const check=db.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems![1].ConditionCheck!;
 expect(check.ConditionExpression).toContain('attribute_not_exists(accountId)');
});
