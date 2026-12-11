import { accountWriteClient } from './account-write-guard';
import { APIGatewayProxyHandler } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, DeleteCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { CORS_HEADERS, ownerIdForEmail, verifyAccountSession } from './auth-utils';
import { permissionAllows } from './share-permissions';

const baseDb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const reply = (statusCode: number, body: object) => ({ statusCode, headers: CORS_HEADERS, body: JSON.stringify(body) });
const normalize = (email: unknown) => typeof email === 'string' ? email.trim().toLowerCase() : '';
const validEmail = (email: string) => email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

// Only the file owner can grant or revoke access. Key envelopes are created in the owner's browser.
export const handler: APIGatewayProxyHandler = async event => {
  const user = await verifyAccountSession((event.headers.Authorization || event.headers.authorization || '').replace(/^Bearer /, ''), process.env.JWT_SECRET!);
  const email = normalize(user?.email);
  if (!email) return reply(401, { error: 'Invalid token' });
  const db = accountWriteClient(baseDb, user!.email!, user!.sessionVersion ?? 0, user!.accountId);
  try {
    const path = event.resource || event.path || '';
    if (path.endsWith('/recipient') && event.httpMethod === 'GET') {
      const recipient = normalize(event.queryStringParameters?.email);
      if (!validEmail(recipient) || recipient === email) return reply(400, { error: 'Enter another registered email address.' });
      const result = await db.send(new GetCommand({ TableName: process.env.USERS_TABLE, Key: { email: recipient }, ConsistentRead: true, ProjectionExpression: 'kyberPublicKey' }));
      if (!result.Item?.kyberPublicKey) return reply(404, { error: 'Account not found.' });
      return reply(200, { publicKey: result.Item.kyberPublicKey });
    }
    if (path.endsWith('/received') && event.httpMethod === 'GET') {
      const items: Record<string, any>[] = [];
      let cursor: Record<string, any> | undefined;
      do {
        const page = await db.send(new QueryCommand({ TableName: process.env.SHARES_TABLE, IndexName: 'recipient-index', KeyConditionExpression: 'recipient = :recipient', ExpressionAttributeValues: { ':recipient': email }, ExclusiveStartKey: cursor }));
        items.push(...(page.Items || [])); cursor = page.LastEvaluatedKey;
      } while (cursor);
      const shares = await Promise.all(items.filter(item => !item.expiresAt || item.expiresAt > Date.now()).map(async item => {
        const current = await db.send(new GetCommand({ TableName: process.env.SHARES_TABLE, Key: { fileId: item.fileId, recipient: email }, ConsistentRead: true }));
        if (!current.Item || typeof current.Item.permission !== 'string' || !permissionAllows(current.Item, 'preview')) return null;
        item = current.Item;
        const file = await db.send(new GetCommand({ TableName: process.env.FILES_TABLE, Key: { fileId: item.fileId }, ConsistentRead: true }));
        const owner = await db.send(new GetCommand({TableName: process.env.USERS_TABLE, Key: {email: item.ownerEmail}, ConsistentRead: true, ProjectionExpression: 'accountId, deletionState'}));
        if (!owner.Item || owner.Item.deletionState || !file.Item || file.Item.ownerID !== ownerIdForEmail(item.ownerEmail, owner.Item.accountId) || file.Item.fileStatus !== 'uploaded') return null;
        return { fileId: item.fileId, ownerEmail: item.ownerEmail, permission: item.permission, permissionVersion: item.permissionVersion, expiresAt: item.expiresAt, wrappedKey: item.wrappedKey, encryptedMetadata: file.Item.encryptedMetadata, fileSize: file.Item.fileSize, fileStatus: file.Item.fileStatus, uploadTimestamp: file.Item.uploadTimestamp };
      }));
      return reply(200, { shares: shares.filter(Boolean) });
    }
    if (path.endsWith('/sent') && event.httpMethod === 'GET') {
      const items: string[] = [];
      let cursor: Record<string, any> | undefined;
      do {
        const page = await db.send(new QueryCommand({ TableName: process.env.SHARES_TABLE, IndexName: 'owner-index', KeyConditionExpression: 'ownerEmail = :owner', ExpressionAttributeValues: { ':owner': email }, ExclusiveStartKey: cursor }));
        items.push(...(page.Items || []).filter(item => !item.expiresAt || item.expiresAt > Date.now()).map(item => item.fileId));
        cursor = page.LastEvaluatedKey;
      } while (cursor);
      const owned = await Promise.all([...new Set(items)].map(async fileId => {
        const {Item} = await db.send(new GetCommand({TableName: process.env.FILES_TABLE, Key: {fileId}, ConsistentRead: true}));
        return Item?.ownerID === ownerIdForEmail(email, user!.accountId) ? fileId : null;
      }));
      return reply(200, { fileIds: owned.filter(Boolean) });
    }
    const fileId = event.pathParameters?.fileId;
    if (!fileId) return reply(400, { error: 'File is required.' });
    const file = await db.send(new GetCommand({ TableName: process.env.FILES_TABLE, Key: { fileId }, ConsistentRead: true }));
    if (!file.Item || file.Item.ownerID !== ownerIdForEmail(email, user!.accountId) || file.Item.fileStatus !== 'uploaded') return reply(404, { error: 'File not found.' });
    if (event.httpMethod === 'GET') {
      const shares: {recipient: string; permission: string; expiresAt?: number}[] = [];
      let cursor: Record<string, any> | undefined;
      do {
        const page = await db.send(new QueryCommand({ TableName: process.env.SHARES_TABLE, KeyConditionExpression: 'fileId = :fileId', ExpressionAttributeValues: { ':fileId': fileId }, ConsistentRead: true, ExclusiveStartKey: cursor }));
        shares.push(...(page.Items || []).map(({ recipient, permission, permissionVersion, expiresAt }) => ({ recipient, permission, permissionVersion, expiresAt })));
        cursor = page.LastEvaluatedKey;
      } while (cursor);
      return reply(200, { shares });
    }
    const data = JSON.parse(event.body || '{}');
    const recipient = normalize(data.email);
    if (!validEmail(recipient) || recipient === email) return reply(400, { error: 'Enter another registered email address.' });
    if (event.httpMethod === 'DELETE') {
      await db.send(new DeleteCommand({ TableName: process.env.SHARES_TABLE, Key: { fileId, recipient } }));
      return reply(200, { success: true });
    }
    if (event.httpMethod === 'POST') {
      const validPermission = data.permissionVersion === undefined ? data.permission === 'view' : data.permissionVersion === 2 && ['view', 'view_download'].includes(data.permission);
      if (!validPermission || typeof data.wrappedKey !== 'string' || Buffer.from(data.wrappedKey, 'base64').length !== 1128 || (data.expiresAt != null && (!Number.isSafeInteger(data.expiresAt) || data.expiresAt <= Date.now()))) return reply(400, { error: 'Invalid share settings.' });
      const account = await db.send(new GetCommand({ TableName: process.env.USERS_TABLE, Key: { email: recipient }, ConsistentRead: true, ProjectionExpression: 'kyberPublicKey, accountId' }));
      if (!account.Item?.kyberPublicKey || account.Item.kyberPublicKey !== data.recipientPublicKey) return reply(409, { error: 'Recipient account changed. Please try again.' });
      await db.send(new TransactWriteCommand({TransactItems: [{Put: { TableName: process.env.SHARES_TABLE, Item: { fileId, recipient, ownerEmail: email, permission: data.permission, ...(data.permissionVersion === 2 ? {permissionVersion: 2} : {}), wrappedKey: data.wrappedKey, ...(data.expiresAt ? { expiresAt: data.expiresAt } : {}) }, ...(data.permissionVersion === 2 ? {} : {ConditionExpression: 'attribute_not_exists(permissionVersion)'}) }}, {ConditionCheck: {TableName: process.env.USERS_TABLE, Key: {email: recipient}, ConditionExpression: 'kyberPublicKey = :key AND ' + (account.Item.accountId ? 'accountId = :recipientAccountId' : 'attribute_not_exists(accountId)'), ExpressionAttributeValues: {':key': data.recipientPublicKey, ...(account.Item.accountId ? {':recipientAccountId': account.Item.accountId} : {})}}}]}));
      return reply(200, { success: true });
    }
    return reply(405, { error: 'Method not allowed' });
  } catch (error: any) {
    if (error?.name === 'ConditionalCheckFailedException' || error?.name === 'TransactionCanceledException') return reply(409, {error: 'The share or recipient account changed. Reload and try again.'});
    console.error('Sharing operation failed', error);
    return reply(error instanceof SyntaxError ? 400 : 500, { error: 'Could not complete the sharing request.' });
  }
};
