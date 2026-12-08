import { afterEach, expect, it, vi } from 'vitest'
import { decryptFile, deriveDeterministicUUID, deserializeWrappedKey, encryptFile, encryptMetadata, generateIdentity, serializeWrappedKey, uint8ToBase64, zeroFill } from './crypto'
import { clearSessionPrivateKey, setSessionPrivateKey } from './session-keys'

const state = vi.hoisted(() => ({ folders: [] as any[], map: {} as Record<string, string>, revision: 1 }))
vi.mock('./vault-state', () => ({flushVaultState: vi.fn(async () => {}), vaultStateRevision: () => state.revision}))
vi.mock('./folder-store', () => ({loadFolders: () => state.folders, loadFileFolderMap: () => state.map}))
vi.mock('./trash-store', () => ({loadTrash: () => []}))
import { fetchFolderFileRecord, fetchReceivedFolderManifests, revokeFolderManifest } from './folder-share-api'
import { shareFolder, synchronizeFolderShares } from './folder-share-sync'

afterEach(() => { clearSessionPrivateKey(); vi.restoreAllMocks() })

it('shares nested files between two identities, updates membership, and removes access', async () => {
  const owner = await generateIdentity(), recipient = await generateIdentity(), stranger = await generateIdentity()
  const ownerEmail = 'owner@example.com', recipientEmail = 'recipient@example.com'
  const ownerId = deriveDeterministicUUID(ownerEmail), folderId = crypto.randomUUID(), nestedId = crypto.randomUUID(), otherId = crypto.randomUUID()
  const firstId = crypto.randomUUID(), secondId = crypto.randomUUID()
  state.folders = [
    {id: folderId, name: 'Private folder', color: 'cyan', createdAt: '', updatedAt: '', parentId: null},
    {id: nestedId, name: 'Nested', color: 'cyan', createdAt: '', updatedAt: '', parentId: folderId},
    {id: otherId, name: 'Other', color: 'cyan', createdAt: '', updatedAt: '', parentId: null},
  ]
  state.map = {[firstId]: nestedId}; state.revision = 1
  const files: Record<string, any> = {}
  for (const [id, name, content] of [[firstId, 'first.txt', 'first content'], [secondId, 'second.txt', 'second content']]) {
    const encrypted = await encryptFile(new TextEncoder().encode(content).buffer as ArrayBuffer, name, owner.publicKey, id, ownerId)
    files[id] = {fileId: id, fileSize: encrypted.blob.length, blob: encrypted.blob, wrappedKey: serializeWrappedKey(encrypted.wrappedKey), encryptedMetadata: await encryptMetadata({fileName: name, mimeType: 'text/plain', originalSize: content.length, compressed: encrypted.compressed}, encrypted.dek, id, ownerId)}
    zeroFill(encrypted.dek)
  }
  let share: any = null
  const grants: Record<string, {wrappedKey: string; folderWrappedKey: string}> = {}
  const response = (data: object, status = 200) => new Response(JSON.stringify(data), {status})
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input), method = init?.method || 'GET', body = init?.body ? JSON.parse(String(init.body)) : {}
    if (url.startsWith('shares/recipient')) return response({publicKey: uint8ToBase64(recipient.publicKey)})
    if (url.endsWith('folder-shares/received')) return response({shares: share && share.vaultRevision === state.revision ? [{...share, folderId, ownerEmail}] : []})
    const fileMatch = url.match(/files\/([^/?]+)\/download(?:\?folderId=([^&]+))?$/)
    if (fileMatch) {
      const file = files[fileMatch[1]]
      if (!file) return response({error: 'File not found'}, 404)
      if (!fileMatch[2]) return response(file)
      const grant = grants[fileMatch[1]]
      if (!share || share.vaultRevision !== state.revision || !grant || grant.folderWrappedKey !== share.wrappedKey) return response({error: 'Access denied'}, 403)
      return response({...file, wrappedKey: grant.wrappedKey})
    }
    const fileGrant = url.match(/folder-shares\/([^/]+)\/files\/([^/]+)$/)
    if (fileGrant && method === 'POST') {
      if (!share || body.folderWrappedKey !== share.wrappedKey) return response({error: 'Access changed'}, 409)
      grants[fileGrant[2]] = {wrappedKey: body.wrappedKey, folderWrappedKey: body.folderWrappedKey}
      return response({success: true})
    }
    const folderMatch = url.match(/folder-shares\/([^/]+)$/)
    if (folderMatch && method === 'GET') return response({shares: folderMatch[1] === folderId && share ? [{recipient: recipientEmail, wrappedKey: share.wrappedKey}] : []})
    if (folderMatch && method === 'POST') {
      if (body.vaultRevision !== state.revision || (body.previousWrappedKey ? share?.wrappedKey !== body.previousWrappedKey : !!share)) return response({error: 'Access changed'}, 409)
      share = body
      return response({success: true})
    }
    if (folderMatch && method === 'DELETE') {share = null; return response({success: true})}
    throw new Error(`Unexpected request: ${url}`)
  })
  setSessionPrivateKey(owner.privateKey.slice())
  await shareFolder('owner', ownerEmail, folderId, recipientEmail)
  expect(JSON.stringify(share.manifest)).not.toContain('Private folder')
  setSessionPrivateKey(recipient.privateKey.slice())
  let received = await fetchReceivedFolderManifests('recipient')
  expect(received[0].manifest.fileIds).toEqual([firstId])
  const record = await fetchFolderFileRecord('recipient', received[0], firstId)
  expect(record.fileName).toBe('first.txt')
  const opened = await decryptFile(files[firstId].blob, recipient.privateKey, firstId, ownerId, deserializeWrappedKey(grants[firstId].wrappedKey))
  expect(new TextDecoder().decode(opened.plaintext)).toBe('first content')
  await expect(decryptFile(files[firstId].blob, stranger.privateKey, firstId, ownerId, deserializeWrappedKey(grants[firstId].wrappedKey))).rejects.toThrow()
  zeroFill(opened.dek)
  state.map = {[firstId]: otherId, [secondId]: nestedId}; state.revision++
  expect(await fetchReceivedFolderManifests('recipient')).toHaveLength(0)
  setSessionPrivateKey(owner.privateKey.slice())
  await synchronizeFolderShares('owner', ownerEmail)
  setSessionPrivateKey(recipient.privateKey.slice())
  received = await fetchReceivedFolderManifests('recipient')
  expect(received[0].manifest.fileIds).toEqual([secondId])
  expect((await fetchFolderFileRecord('recipient', received[0], secondId)).fileName).toBe('second.txt')
  await expect(fetchFolderFileRecord('recipient', received[0], firstId)).rejects.toThrow()
  setSessionPrivateKey(owner.privateKey.slice())
  await revokeFolderManifest('owner', folderId, recipientEmail)
  setSessionPrivateKey(recipient.privateKey.slice())
  expect(await fetchReceivedFolderManifests('recipient')).toHaveLength(0)
  await expect(fetchFolderFileRecord('recipient', received[0], secondId)).rejects.toThrow('Access denied')
  zeroFill(owner.privateKey); zeroFill(recipient.privateKey); zeroFill(stranger.privateKey)
})
