import { DynamoDBDocumentClient, PutCommand, UpdateCommand, DeleteCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';

/** A write must see the actor's current session and active account in the same transaction. */
export function accountWriteClient(db: DynamoDBDocumentClient, email: string, version: number = 0, accountId?: string): DynamoDBDocumentClient {
  const active = (accountId ? 'accountId = :qvAccountId' : 'attribute_not_exists(accountId)') + ' AND attribute_exists(email) AND attribute_not_exists(deletionState) AND (sessionVersion = :qvVersion OR (attribute_not_exists(sessionVersion) AND :qvVersion = :qvZero))';
  const values = { ':qvVersion': version, ':qvZero': 0, ...(accountId ? {':qvAccountId': accountId} : {}) };
  return { send: async (command: any) => {
    const input = command.input;
    let items: any[];
    if (command instanceof TransactWriteCommand) items = input.TransactItems.map((item: any) => ({...item}));
    else if (command instanceof PutCommand || command instanceof UpdateCommand || command instanceof DeleteCommand) {
      // Transactions do not support ReturnValues. Reject rather than silently change caller semantics.
      if (input.ReturnValues && input.ReturnValues !== 'NONE') throw new Error('Guarded mutation cannot return item values');
      const {ReturnValues, ...write} = input;
      items = [{[command instanceof PutCommand ? 'Put' : command instanceof UpdateCommand ? 'Update' : 'Delete']: write}];
    } else return db.send(command);
    let guarded = false;
    for (const item of items) {
      const kind = Object.keys(item)[0], write = item[kind];
      const key = write.Key || write.Item;
      if (write.TableName === process.env.USERS_TABLE && key?.email !== email && kind === 'ConditionCheck') {
        item[kind] = {...write, ConditionExpression: `(${write.ConditionExpression}) AND attribute_not_exists(deletionState)`};
      }
      if (write.TableName === process.env.USERS_TABLE && key?.email === email) {
        if (kind === 'Put' || kind === 'Delete') throw new Error('Protected handler cannot replace or remove its account');
        item[kind] = {...write, ConditionExpression: write.ConditionExpression ? `(${write.ConditionExpression}) AND (${active})` : active,
          ExpressionAttributeValues: {...write.ExpressionAttributeValues, ...values}};
        guarded = true;
      }
    }
    const recipients = new Set<string>();
    for (const item of items) {
      const put = item.Put;
      if (!put) continue;
      if ([process.env.SHARES_TABLE, process.env.FOLDER_SHARES_TABLE].includes(put.TableName) && put.Item?.recipient) recipients.add(put.Item.recipient);
      if (put.TableName === process.env.FOLDER_FILE_KEYS_TABLE && typeof put.Item?.grantId === 'string') recipients.add(put.Item.grantId.split(':').slice(2).join(':'));
    }
    for (const recipient of recipients) {
      if (!recipient || recipient === email || items.some(item => item.ConditionCheck?.TableName === process.env.USERS_TABLE && item.ConditionCheck.Key?.email === recipient)) continue;
      items.push({ConditionCheck: {TableName: process.env.USERS_TABLE, Key: {email: recipient}, ConditionExpression: 'attribute_exists(email) AND attribute_not_exists(deletionState)'}});
    }
    if (!guarded) items.push({ConditionCheck: {TableName: process.env.USERS_TABLE, Key: {email}, ConditionExpression: active, ExpressionAttributeValues: values}});
    if (items.length > 100) throw new Error('Account guard exceeds transaction limit');
    try {
      return await db.send(new TransactWriteCommand({...((command instanceof TransactWriteCommand) ? input : {}), TransactItems: items}));
    } catch (error: any) {
      // Preserve the single-item conditional-write API contract used by quota and conflict handling.
      if (!(command instanceof TransactWriteCommand) && error?.name === 'TransactionCanceledException' && error.CancellationReasons?.[0]?.Code === 'ConditionalCheckFailed') {
        throw Object.assign(new Error('Item condition failed'), {name: 'ConditionalCheckFailedException'});
      }
      throw error;
    }
  }} as DynamoDBDocumentClient;
}
