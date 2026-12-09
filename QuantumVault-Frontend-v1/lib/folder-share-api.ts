import { base64ToUint8, deserializeWrappedKey, serializeWrappedKey, unwrapDek, wrapDekForRecipient, zeroFill } from './crypto'
import { decryptFolderManifest, encryptFolderManifest, newFolderShareKey, unwrapFolderShareKey, wrapFolderShareKey, type EncryptedFolderManifest } from './folder-share-crypto'
import { sessionPrivateKey } from './session-keys'
import { type Folder } from './folder-store'
import { deriveDeterministicUUID } from './crypto'
import { resolveSessionFileRecords, type FileRecord } from './api'
import { flushVaultState, vaultStateRevision } from './vault-state'
import type { SharePermission } from './share-permissions'

const apiUrl = process.env.NEXT_PUBLIC_API_URL || ''
export interface SharedFolderManifest {
  folders: Folder[]
  fileIds: string[]
  /** Folder locations are encrypted inside the manifest along with the names. */
  fileFolders?: Record<string, string>
}
export type { SharePermission } from './share-permissions'
export interface ReceivedFolderShare { folderId: string; ownerEmail: string; expiresAt?: number; manifest: SharedFolderManifest; permission?: SharePermission; permissionVersion?: 2 }
export interface SharedFolderRecord {
  folderId: string
  ownerEmail: string
  wrappedKey: string
  manifest: EncryptedFolderManifest
  expiresAt?: number
  permission?: SharePermission
  permissionVersion?: 2
}
export interface FolderShareAccess { recipient: string; expiresAt?: number; wrappedKey: string; permission?: SharePermission; permissionVersion?: 2 }

async function request<T>(token: string, path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${apiUrl}${path}`, { ...options, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...options.headers } })
  if (!response.ok) {
    let message = 'Folder sharing is unavailable.'
    try { message = (await response.json()).error || message } catch { /* use the default message */ }
    throw new Error(message)
  }
  return response.json() as Promise<T>
}

/** Encrypt and send only this folder manifest and key envelope to the service. */
export async function grantFolderManifest(token: string, folderId: string, recipientEmail: string, manifest: SharedFolderManifest, expiresAt?: number, previousWrappedKey?: string, expectedRevision?: number, permission?: SharePermission): Promise<string> {
  await flushVaultState()
  const vaultRevision = vaultStateRevision()
  if (expectedRevision !== undefined && vaultRevision !== expectedRevision) throw new Error('Folders changed. Please retry.')
  const email = recipientEmail.trim().toLowerCase()
  const recipient = await request<{ publicKey: string }>(token, `shares/recipient?email=${encodeURIComponent(email)}`)
  const folderKey = newFolderShareKey()
  try {
    const [encrypted, wrappedKey] = await Promise.all([
      encryptFolderManifest(folderId, folderKey, manifest),
      wrapFolderShareKey(folderId, folderKey, base64ToUint8(recipient.publicKey)),
    ])
    await request(token, `folder-shares/${encodeURIComponent(folderId)}`, {
      method: 'POST',
      body: JSON.stringify({ email, expiresAt, recipientPublicKey: recipient.publicKey, wrappedKey, manifest: encrypted, vaultRevision, previousWrappedKey, ...(permission ? {permission, permissionVersion: 2} : {}) }),
    })
    return wrappedKey
  } finally { zeroFill(folderKey) }
}

export async function fetchReceivedFolderManifests(token: string): Promise<ReceivedFolderShare[]> {
  const result = await request<{ shares: SharedFolderRecord[] }>(token, 'folder-shares/received')
  return Promise.all(result.shares.map(async share => {
    const key = await unwrapFolderShareKey(share.folderId, share.wrappedKey, sessionPrivateKey())
    try {
      const manifest = await decryptFolderManifest<SharedFolderManifest>(share.folderId, key, share.manifest)
      return { folderId: share.folderId, ownerEmail: share.ownerEmail, expiresAt: share.expiresAt, permission: share.permission, permissionVersion: share.permissionVersion, manifest }
    } finally { zeroFill(key) }
  }))
}

/** Read metadata through the folder access check; the backend never sees filenames. */
export async function fetchFolderFileRecord(token: string, share: ReceivedFolderShare, fileId: string): Promise<FileRecord> {
  if (!share.manifest.fileIds.includes(fileId)) throw new Error('File is not in this shared folder.')
  const record = await request<FileRecord>(token, `files/${encodeURIComponent(fileId)}/download?folderId=${encodeURIComponent(share.folderId)}`)
  if (record.fileId !== fileId || !record.wrappedKey || !record.encryptedMetadata) throw new Error('Shared file metadata is unavailable.')
  const [resolved] = await resolveSessionFileRecords([record], deriveDeterministicUUID(share.ownerEmail))
  if (!resolved.fileName || resolved.fileName === 'File unavailable') throw new Error('Could not open shared file metadata.')
  return resolved
}

export async function revokeFolderManifest(token: string, folderId: string, email: string, expectedWrappedKey?: string): Promise<void> {
  await request(token, `folder-shares/${encodeURIComponent(folderId)}`, { method: 'DELETE', body: JSON.stringify({ email: email.trim().toLowerCase(), expectedWrappedKey }) })
}

export async function listFolderShares(token: string, folderId: string): Promise<FolderShareAccess[]> {
  const result = await request<{ shares: FolderShareAccess[] }>(token, `folder-shares/${encodeURIComponent(folderId)}`)
  return result.shares
}

/** Folder names remain in the owner's encrypted vault; check access for those folders only. */
export async function fetchSentFolderIds(token: string, folders: Pick<Folder, 'id'>[]): Promise<string[]> {
  const now = Date.now()
  const results = await Promise.all(folders.map(async folder => ({
    id: folder.id,
    shares: await listFolderShares(token, folder.id),
  })))
  return results.filter(({ shares }) => shares.some(share => share.expiresAt == null || share.expiresAt > now)).map(({ id }) => id)
}

/** Give one folder recipient access to a file without sending its plaintext key. */
export async function grantFolderFile(token: string, folderId: string, fileId: string, recipientEmail: string, folderWrappedKey: string): Promise<void> {
  const email = recipientEmail.trim().toLowerCase()
  const recipient = await request<{ publicKey: string }>(token, `shares/recipient?email=${encodeURIComponent(email)}`)
  const file = await request<{ wrappedKey: string }>(token, `files/${encodeURIComponent(fileId)}/download`)
  const dek = await unwrapDek(sessionPrivateKey(), deserializeWrappedKey(file.wrappedKey), fileId)
  try {
    const wrappedKey = serializeWrappedKey(await wrapDekForRecipient(dek, base64ToUint8(recipient.publicKey), fileId))
    await request(token, `folder-shares/${encodeURIComponent(folderId)}/files/${encodeURIComponent(fileId)}`, {
      method: 'POST', body: JSON.stringify({ email, recipientPublicKey: recipient.publicKey, wrappedKey, folderWrappedKey }),
    })
  } finally { zeroFill(dek) }
}

/** Remove only the file access derived from this folder, leaving direct shares intact. */
export async function revokeFolderFile(token: string, folderId: string, fileId: string, recipientEmail: string): Promise<void> {
  await request(token, `folder-shares/${encodeURIComponent(folderId)}/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE', body: JSON.stringify({ email: recipientEmail.trim().toLowerCase() }),
  })
}
