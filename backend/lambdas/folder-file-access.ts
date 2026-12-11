import { accountWriteClient } from './account-write-guard';
import { APIGatewayProxyHandler } from 'aws-lambda';
import { createHash } from 'crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { CORS_HEADERS, ownerIdForEmail, verifyAccountSession } from './auth-utils';
const baseDb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const reply = (statusCode: number, body: object) => ({ statusCode, headers: CORS_HEADERS, body: JSON.stringify(body) });
const uuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

export const handler: APIGatewayProxyHandler = async event => {
  const user = await verifyAccountSession((event.headers.Authorization || event.headers.authorization || '').replace(/^Bearer /, ''), process.env.JWT_SECRET!);
  if (!user?.email) return reply(401, { error: 'Invalid token' });
  const db = accountWriteClient(baseDb, user.email, user.sessionVersion ?? 0, user.accountId);
  const folderId = event.pathParameters?.folderId || '', fileId = event.pathParameters?.fileId || '';
  if (!uuid(folderId) || !uuid(fileId)) return reply(400, { error: 'Invalid folder or file' });
  try {
    const body = JSON.parse(event.body || '{}');
    const recipient = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!recipient || recipient === user.email.trim().toLowerCase() || recipient.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) return reply(400, {error: 'Invalid recipient'});
    const owner = ownerIdForEmail(user.email, user.accountId), shareId = `${owner}:${folderId}`, grantId = `${shareId}:${recipient}`;
    const {Item: file} = await db.send(new GetCommand({TableName: process.env.FILES_TABLE, Key: {fileId}, ConsistentRead: true}));
    if (!file || file.ownerID !== owner || file.fileStatus !== 'uploaded') return reply(404, {error: 'File not found'});
    if (event.httpMethod === 'DELETE') {
      await db.send(new TransactWriteCommand({TransactItems: [{ConditionCheck: {TableName: process.env.USERS_TABLE, Key: {email: user.email}, ConditionExpression: 'attribute_exists(email)'}}, {ConditionCheck: {TableName: process.env.FILES_TABLE, Key: {fileId}, ConditionExpression: 'ownerID = :owner', ExpressionAttributeValues: {':owner': owner}}}, {Delete: {TableName: process.env.FOLDER_FILE_KEYS_TABLE, Key: {fileId, grantId}}}]}));
      return reply(200, {success: true});
    }
    if (event.httpMethod !== 'POST') return reply(405, {error: 'Method not allowed'});
    if (typeof body.wrappedKey !== 'string' || Buffer.from(body.wrappedKey, 'base64').length !== 1128 || typeof body.recipientPublicKey !== 'string' || typeof body.folderWrappedKey !== 'string') return reply(400, {error: 'Invalid file key'});
    const {Item: share} = await db.send(new GetCommand({TableName: process.env.FOLDER_SHARES_TABLE, Key: {shareId, recipient}, ConsistentRead: true}));
    if (!share || !share.wrappedKey || (share.expiresAt && share.expiresAt <= Date.now())) return reply(404, {error: 'Folder access not found'});
    if (share.wrappedKey !== body.folderWrappedKey) return reply(409, {error: 'Folder access changed. Please retry.'});
    const {Item: account} = await db.send(new GetCommand({TableName: process.env.USERS_TABLE, Key: {email: recipient}, ConsistentRead: true, ProjectionExpression: 'kyberPublicKey, accountId'}));
    if (!account?.kyberPublicKey || account.kyberPublicKey !== body.recipientPublicKey) return reply(409, {error: 'Recipient account changed. Please try again.'});
    await db.send(new TransactWriteCommand({TransactItems: [
      {ConditionCheck: {TableName: process.env.USERS_TABLE, Key: {email: user.email}, ConditionExpression: 'attribute_exists(email)'}},
      {ConditionCheck: {TableName: process.env.FILES_TABLE, Key: {fileId}, ConditionExpression: 'ownerID = :owner AND fileStatus = :status', ExpressionAttributeValues: {':owner': owner, ':status': 'uploaded'}}},
      {ConditionCheck: {TableName: process.env.FOLDER_SHARES_TABLE, Key: {shareId, recipient}, ConditionExpression: 'wrappedKey = :envelope AND (attribute_not_exists(expiresAt) OR expiresAt > :now)', ExpressionAttributeValues: {':envelope': share.wrappedKey, ':now': Date.now()}}},
      {ConditionCheck: {TableName: process.env.USERS_TABLE, Key: {email: recipient}, ConditionExpression: 'kyberPublicKey = :key AND ' + (account.accountId ? 'accountId = :recipientAccountId' : 'attribute_not_exists(accountId)'), ExpressionAttributeValues: {':key': body.recipientPublicKey, ...(account.accountId ? {':recipientAccountId': account.accountId} : {})}}},
      {Put: {TableName: process.env.FOLDER_FILE_KEYS_TABLE, Item: {fileId, grantId, recipient, folderId, shareKeyDigest: digest(share.wrappedKey), wrappedKey: body.wrappedKey}}},
    ]}));
    return reply(200, {success: true});
  } catch (error: any) {
    if (error?.name === 'TransactionCanceledException') return reply(409, {error: 'Access changed. Please retry.'});
    return reply(error instanceof SyntaxError ? 400 : 500, {error: 'Could not update file access'});
  }
};
