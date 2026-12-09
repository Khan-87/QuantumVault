import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  folders: [] as Array<{id: string; name: string; color: string; createdAt: string; updatedAt: string; parentId?: string | null}>,
  map: {} as Record<string, string>, trash: [] as Array<{id: string}>, revision: 1,
  shares: {} as Record<string, Array<{recipient: string; wrappedKey: string; expiresAt?: number}>>,
  failFile: false,
}))
vi.mock('./vault-state', () => ({flushVaultState: vi.fn(async () => {}), vaultStateRevision: () => state.revision}))
vi.mock('./folder-store', () => ({loadFolders: () => state.folders, loadFileFolderMap: () => state.map}))
vi.mock('./trash-store', () => ({loadTrash: () => state.trash}))
vi.mock('./folder-share-api', () => ({
  listFolderShares: vi.fn(async (_token: string, id: string) => state.shares[id] || []),
  grantFolderManifest: vi.fn(async () => 'new-envelope'),
  grantFolderFile: vi.fn(async () => {if (state.failFile) throw new Error('Grant failed')}),
  revokeFolderManifest: vi.fn(async () => {}),
}))
import { grantFolderFile, grantFolderManifest, revokeFolderManifest } from './folder-share-api'
import { shareFolder, synchronizeFolderShares } from './folder-share-sync'

describe('folder sharing synchronization', () => {
  beforeEach(() => {
    vi.clearAllMocks(); state.revision = 1; state.failFile = false; state.trash = []
    state.folders = [
      {id: 'root', name: 'Root', color: 'cyan', createdAt: '', updatedAt: '', parentId: null},
      {id: 'nested', name: 'Nested', color: 'cyan', createdAt: '', updatedAt: '', parentId: 'root'},
      {id: 'other', name: 'Other', color: 'cyan', createdAt: '', updatedAt: '', parentId: null},
    ]
    state.map = {one: 'root', two: 'nested', unrelated: 'other'}
    state.shares = {root: [{recipient: 'recipient@example.com', wrappedKey: 'old-envelope'}]}
  })
  it('updates nested files, excludes moved and trashed files, and checks the previous share', async () => {
    state.map.one = 'other'; state.map.newFile = 'nested'; state.trash = [{id: 'two'}]; state.revision = 4
    await synchronizeFolderShares('token', 'owner@example.com')
    expect(grantFolderManifest).toHaveBeenCalledWith('token', 'root', 'recipient@example.com', expect.objectContaining({fileIds: ['newFile'], fileFolders: {newFile: 'nested'}}), undefined, 'old-envelope', 4, undefined)
    expect(grantFolderFile).toHaveBeenCalledTimes(1)
    expect(grantFolderFile).toHaveBeenCalledWith('token', 'root', 'newFile', 'recipient@example.com', 'new-envelope')
  })
  it('removes a newly created share if a file grant fails', async () => {
    state.failFile = true
    await expect(shareFolder('token', 'owner@example.com', 'root', 'recipient@example.com')).rejects.toThrow('Grant failed')
    expect(revokeFolderManifest).toHaveBeenCalledWith('token', 'root', 'recipient@example.com', 'new-envelope')
  })
  it('does not delete an existing share when an update fails', async () => {
    state.failFile = true
    await expect(synchronizeFolderShares('token', 'owner@example.com')).rejects.toThrow('Grant failed')
    expect(revokeFolderManifest).not.toHaveBeenCalled()
  })
  it('preserves a versioned permission during automatic updates', async () => {
    state.shares = {root: [{recipient: 'recipient@example.com', wrappedKey: 'old-envelope', permission: 'view', permissionVersion: 2} as any]}
    await synchronizeFolderShares('token', 'owner@example.com')
    expect(grantFolderManifest).toHaveBeenCalledWith('token', 'root', 'recipient@example.com', expect.anything(), undefined, 'old-envelope', 1, 'view')
  })
  it('updates older edit shares to the supported view and download permission', async () => {
    state.shares = {root: [{recipient: 'recipient@example.com', wrappedKey: 'old-envelope', permission: 'edit_download', permissionVersion: 2} as any]}
    await synchronizeFolderShares('token', 'owner@example.com')
    expect(grantFolderManifest).toHaveBeenCalledWith('token', 'root', 'recipient@example.com', expect.anything(), undefined, 'old-envelope', 1, 'view_download')
  })
  it('does not renew an expired folder share', async () => {
    state.shares = {root: [{recipient: 'recipient@example.com', wrappedKey: 'old-envelope', expiresAt: Date.now() - 1000}]}
    await synchronizeFolderShares('token', 'owner@example.com')
    expect(grantFolderManifest).not.toHaveBeenCalled()
    expect(grantFolderFile).not.toHaveBeenCalled()
  })
})
