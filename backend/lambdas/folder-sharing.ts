import { accountWriteClient } from './account-write-guard';
import { APIGatewayProxyHandler } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { CORS_HEADERS, ownerIdForEmail, verifyAccountSession } from './auth-utils';
import { permissionAllows } from './share-permissions';

const baseDb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const reply = (statusCode: number, body: object) => ({ statusCode, headers: CORS_HEADERS, body: JSON.stringify(body) });
const normalize = (value: unknown) => typeof value === 'string' ? value.trim().toLowerCase() : '';
const emailValid = (value: string) => value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const uuidValid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

/** Stores encrypted manifests and recipient key envelopes, never plaintext folder content. */
export const handler: APIGatewayProxyHandler = async event => {
  const user = await verifyAccountSession((event.headers.Authorization || event.headers.authorization || '').replace(/^Bearer /, ''), process.env.JWT_SECRET!);
  const email = normalize(user?.email);
  if (!email) return reply(401, { error: 'Invalid token' });
  const db = accountWriteClient(baseDb, user!.email!, user!.sessionVersion ?? 0, user!.accountId);
  try {
    if ((event.resource || '').endsWith('/received') && event.httpMethod === 'GET') {
      const shares: Record<string, unknown>[] = [];
      let cursor: Record<string, unknown> | undefined;
      do {
        const page = await db.send(new QueryCommand({ TableName: process.env.FOLDER_SHARES_TABLE, IndexName: 'recipient-index', KeyConditionExpression: 'recipient = :recipient', ExpressionAttributeValues: { ':recipient': email }, ExclusiveStartKey: cursor }));
        for (const candidate of page.Items || []) {
          const { Item } = await db.send(new GetCommand({ TableName: process.env.FOLDER_SHARES_TABLE, Key: { shareId: candidate.shareId, recipient: email }, ConsistentRead: true }));
          if (Item && permissionAllows(Item, 'preview')) {
            const owner = await db.send(new GetCommand({ TableName: process.env.USERS_TABLE, Key: { email: Item.ownerEmail }, ConsistentRead: true, ProjectionExpression: 'vaultRevision, deletionState, accountId' }));
            if (owner.Item && !owner.Item.deletionState && Item.shareId === `${ownerIdForEmail(Item.ownerEmail, owner.Item.accountId)}:${Item.folderId}` && (owner.Item.vaultRevision || 0) === Item.vaultRevision) shares.push(Item);
          }
        }
        cursor = page.LastEvaluatedKey;
      } while (cursor);
      return reply(200, { shares });
    }
    const folderId = event.pathParameters?.folderId || '';
    if (!uuidValid(folderId)) return reply(400, { error: 'Invalid folder' });
    const shareId = `${ownerIdForEmail(email, user!.accountId)}:${folderId}`;
    if (event.httpMethod === 'GET') {
      const shares: Record<string, unknown>[] = [];
      let cursor: Record<string, unknown> | undefined;
      do {
        const page = await db.send(new QueryCommand({ TableName: process.env.FOLDER_SHARES_TABLE, KeyConditionExpression: 'shareId = :shareId', ExpressionAttributeValues: { ':shareId': shareId }, ConsistentRead: true, ExclusiveStartKey: cursor }));
        shares.push(...(page.Items || []).map(({ recipient, expiresAt, wrappedKey, permission, permissionVersion }) => ({ recipient, expiresAt, wrappedKey, permission, permissionVersion })));
        cursor = page.LastEvaluatedKey;
      } while (cursor);
      return reply(200, { shares });
    }
    const data = JSON.parse(event.body || '{}');
    const recipient = normalize(data.email);
    if (!emailValid(recipient) || recipient === email) return reply(400, { error: 'Enter another registered email address.' });
    if (event.httpMethod === 'DELETE') {
      if (data.expectedWrappedKey != null && typeof data.expectedWrappedKey !== 'string') return reply(400, { error: 'Invalid folder share' });
      await db.send(new TransactWriteCommand({TransactItems: [
        {ConditionCheck: {TableName: process.env.USERS_TABLE, Key: {email}, ConditionExpression: 'attribute_exists(email)'}},
        {Delete: {TableName: process.env.FOLDER_SHARES_TABLE, Key: {shareId, recipient}, ...(data.expectedWrappedKey ? {ConditionExpression: 'wrappedKey = :expected', ExpressionAttributeValues: {':expected': data.expectedWrappedKey}} : {})}},
      ]}));
      return reply(200, { success: true });
    }
    if (event.httpMethod !== 'POST') return reply(405, { error: 'Method not allowed' });
    const manifest = data.manifest;
    const validPermission = data.permissionVersion === undefined ? data.permission === undefined : data.permissionVersion === 2 && ['view', 'view_download'].includes(data.permission);
    if (!validPermission || !Number.isSafeInteger(data.vaultRevision) || data.vaultRevision < 0 || (data.previousWrappedKey != null && typeof data.previousWrappedKey !== 'string') || typeof data.wrappedKey !== 'string' || Buffer.from(data.wrappedKey, 'base64').length !== 1128 || typeof data.recipientPublicKey !== 'string' || !manifest || manifest.version !== 1 || typeof manifest.nonce !== 'string' || Buffer.from(manifest.nonce, 'base64').length !== 12 || typeof manifest.ciphertext !== 'string' || manifest.ciphertext.length < 24 || manifest.ciphertext.length > 200000 || (data.expiresAt != null && (!Number.isSafeInteger(data.expiresAt) || data.expiresAt <= Date.now()))) return reply(400, { error: 'Invalid folder share' });
    const account = await db.send(new GetCommand({ TableName: process.env.USERS_TABLE, Key: { email: recipient }, ConsistentRead: true, ProjectionExpression: 'kyberPublicKey, accountId' }));
    if (!account.Item?.kyberPublicKey || account.Item.kyberPublicKey !== data.recipientPublicKey) return reply(409, { error: 'Recipient account changed. Please try again.' });
    await db.send(new TransactWriteCommand({ TransactItems: [
      { ConditionCheck: { TableName: process.env.USERS_TABLE, Key: { email }, ConditionExpression: 'attribute_exists(email) AND (vaultRevision = :revision OR (attribute_not_exists(vaultRevision) AND :revision = :zero))', ExpressionAttributeValues: { ':revision': data.vaultRevision, ':zero': 0 } } },
      { ConditionCheck: { TableName: process.env.USERS_TABLE, Key: { email: recipient }, ConditionExpression: 'kyberPublicKey = :key AND ' + (account.Item.accountId ? 'accountId = :recipientAccountId' : 'attribute_not_exists(accountId)'), ExpressionAttributeValues: { ':key': data.recipientPublicKey, ...(account.Item.accountId ? {':recipientAccountId': account.Item.accountId} : {}) } } },
      { Put: { TableName: process.env.FOLDER_SHARES_TABLE, Item: { shareId, recipient, folderId, ownerEmail: email, wrappedKey: data.wrappedKey, manifest, vaultRevision: data.vaultRevision, ...(data.permissionVersion === 2 ? {permissionVersion: 2, permission: data.permission} : {}), ...(data.expiresAt ? { expiresAt: data.expiresAt } : {}) }, ConditionExpression: data.previousWrappedKey ? (data.permissionVersion === 2 ? 'wrappedKey = :previous' : 'wrappedKey = :previous AND attribute_not_exists(permissionVersion)') : 'attribute_not_exists(shareId)', ...(data.previousWrappedKey ? { ExpressionAttributeValues: { ':previous': data.previousWrappedKey } } : {}) } },
    ] }));
    return reply(200, { success: true });
  } catch (error: any) {
    if (error?.name === 'TransactionCanceledException' || error?.name === 'ConditionalCheckFailedException') return reply(409, { error: 'Folder or recipient changed. Reload and retry.' });
    console.error('Folder sharing failed', error);
    return reply(error instanceof SyntaxError ? 400 : 500, { error: 'Could not complete the folder sharing request.' });
  }
};
