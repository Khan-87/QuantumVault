import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { ownerIdForEmail } from './auth-utils';
import { DeleteObjectCommand, HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';

// Keep a tombstone permanently: an old signed PUT (including a request already
// in flight at expiry) can recreate an object after the first deletion.
export async function finishDeletion(db: DynamoDBDocumentClient, s3: S3Client, file: Record<string, any>, email: string) {
  for (const key of [file.s3CiphertextKey, file.s3WrappedKeyRef].filter(Boolean)) {
    try {
      await s3.send(new HeadObjectCommand({Bucket: process.env.BUCKET_NAME, Key: key}));
    } catch (error: any) {
      if (error?.$metadata?.httpStatusCode === 404 || error?.name === 'NotFound' || error?.name === 'NoSuchKey') continue;
      throw error; // A permission or network failure is not proof of absence.
    }
    await s3.send(new DeleteObjectCommand({Bucket: process.env.BUCKET_NAME, Key: key}));
  }
  if (file.fileStatus === 'deleted') return;
  const {Item: account} = await db.send(new GetCommand({TableName: process.env.USERS_TABLE, Key: {email}, ConsistentRead: true}));
  if (!account || account.deletionState || ownerIdForEmail(email, account.accountId) !== file.ownerID) return;
  try {
    await db.send(new TransactWriteCommand({TransactItems: [
      {Update: {TableName: process.env.FILES_TABLE, Key: {fileId: file.fileId},
        UpdateExpression: 'SET fileStatus = :deleted, deletionOwnerEmail = :email REMOVE encryptedMetadata, wrappedKey',
        ConditionExpression: 'ownerID = :owner AND fileStatus = :deleting',
        ExpressionAttributeValues: {':deleted': 'deleted', ':deleting': 'deleting', ':owner': file.ownerID, ':email': email}}},
      {Update: {TableName: process.env.USERS_TABLE, Key: {email},
        UpdateExpression: 'SET storageUsed = storageUsed - :size, pendingFileDeletes = pendingFileDeletes - :one',
        ConditionExpression: (account.accountId ? 'accountId = :generation' : 'attribute_not_exists(accountId)') + ' AND attribute_not_exists(deletionState) AND storageUsed >= :size AND pendingFileDeletes >= :one',
        ExpressionAttributeValues: {':size': file.fileSize || 0, ':one': 1, ...(account.accountId ? {':generation': account.accountId} : {})}}},
    ]}));
  } catch (error: any) {
    if (error?.name !== 'TransactionCanceledException') throw error;
    const {Item} = await db.send(new GetCommand({TableName: process.env.FILES_TABLE, Key: {fileId: file.fileId}, ConsistentRead: true}));
    if (Item?.fileStatus !== 'deleted') throw error;
  }
}
