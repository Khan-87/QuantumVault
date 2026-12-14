import { loadFileFolderMap, loadFolders, type Folder } from './folder-store'
import { loadTrash } from './trash-store'
import { grantFolderFile, grantFolderManifest, listFolderShares, revokeFolderManifest, type FolderShareAccess, type SharePermission } from './folder-share-api'
import { flushVaultState, vaultStateRevision } from './vault-state'

/** Prepare a snapshot only from the organization revision saved by this session. */
async function snapshot(email: string, folderId: string) {
  await flushVaultState()
  const revision = vaultStateRevision()
  const trashed = new Set(loadTrash(email).map(item => item.id))
  const map = Object.fromEntries(Object.entries(loadFileFolderMap(email)).filter(([id]) => !trashed.has(id)))
  return { revision, manifest: folderShareMembers(folderId, loadFolders(email), map) }
}

async function publish(token: string, email: string, folderId: string, recipient: string, expiresAt?: number, previousWrappedKey?: string, permission?: SharePermission) {
  const { revision, manifest } = await snapshot(email, folderId)
  const envelope = await grantFolderManifest(token, folderId, recipient, manifest, expiresAt, previousWrappedKey, revision, permission)
  try {
    for (const id of manifest.fileIds) await grantFolderFile(token, folderId, id, recipient, envelope)
  } catch (error) {
    // A failed new share must not remain partially usable. A synchronization of
    // an existing share is retained so it can be retried by the next sync.
    if (!previousWrappedKey) {
      try { await revokeFolderManifest(token, folderId, recipient, envelope) }
      catch { throw new Error('Sharing did not finish and cleanup failed. Remove the recipient and retry.') }
    }
    throw error
  }
}

export async function shareFolder(token: string, email: string, folderId: string, recipient: string, expiresAt?: number) {
  await publish(token, email, folderId, recipient, expiresAt)
}

/** Rebuild each current recipient's encrypted view and folder-specific file grants. */
export async function synchronizeFolderShares(token: string, email: string): Promise<void> {
  await flushVaultState()
  const folders = loadFolders(email)
  for (const folder of folders) {
    const shares: FolderShareAccess[] = await listFolderShares(token, folder.id)
    for (const share of shares) {
      if (share.expiresAt && share.expiresAt <= Date.now()) continue
      // Editing is no longer offered; retain download access for older edit shares.
      const permission = share.permissionVersion === 2
        ? share.permission === 'edit_download' ? 'view_download' : share.permission
        : undefined
      await publish(token, email, folder.id, share.recipient, share.expiresAt, share.wrappedKey, permission)
    }
  }
}

/** Resolve a shared folder's current subtree without exposing unrelated files. */
export function folderShareMembers(rootId: string, folders: Folder[], fileFolderMap: Record<string, string>) {
  if (!folders.some(folder => folder.id === rootId)) throw new Error('Folder not found')
  const children = new Map<string, string[]>()
  for (const folder of folders) {
    if (!folder.parentId) continue
    const siblings = children.get(folder.parentId) || []
    siblings.push(folder.id)
    children.set(folder.parentId, siblings)
  }
  const included = new Set<string>()
  const pending = [rootId]
  while (pending.length) {
    const id = pending.pop()!
    if (included.has(id)) continue
    included.add(id)
    pending.push(...(children.get(id) || []))
  }
  const fileFolders = Object.fromEntries(Object.entries(fileFolderMap).filter(([, folderId]) => included.has(folderId)))
  return {
    folders: folders.filter(folder => included.has(folder.id)),
    fileIds: Object.keys(fileFolders),
    fileFolders,
  }
}
