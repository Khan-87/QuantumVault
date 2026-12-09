import { afterEach, expect, it, vi } from 'vitest'
import { decryptFile, deriveDeterministicUUID, deserializeWrappedKey, encryptFile, encryptMetadata, generateIdentity, serializeWrappedKey, uint8ToBase64, unwrapDek, wrapDekForRecipient, zeroFill } from './crypto'
import { clearSessionPrivateKey, setSessionPrivateKey } from './session-keys'
import { fetchFolderFileRecord, fetchReceivedFolderManifests, fetchSentFolderIds, grantFolderManifest, grantFolderFile, revokeFolderFile } from './folder-share-api'
import { getDecryptedFileBuffer } from './api'

vi.mock('./vault-state', () => ({ flushVaultState: vi.fn().mockResolvedValue(undefined), vaultStateRevision: () => 3 }))

afterEach(() => { clearSessionPrivateKey(); vi.restoreAllMocks() })
it('lists owned folders with at least one active recipient', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    const id = String(input).split('/').pop()
    const shares = id === 'active' ? [{recipient: 'a@example.com'}, {recipient: 'b@example.com', expiresAt: Date.now() - 1000}]
      : id === 'expired' ? [{recipient: 'a@example.com', expiresAt: Date.now() - 1000}] : []
    return new Response(JSON.stringify({shares}))
  })
  expect(await fetchSentFolderIds('token', [{id: 'active'}, {id: 'expired'}, {id: 'private'}])).toEqual(['active'])
})
it('reports an error instead of silently hiding folders when access lookup fails', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', {status: 500}))
  await expect(fetchSentFolderIds('token', [{id: 'active'}])).rejects.toThrow()
})
it('sends an encrypted manifest that the intended recipient can open', async () => {
  const recipient = await generateIdentity(), folderId = crypto.randomUUID()
  const folder = { id: folderId, name: 'Private folder', color: 'cyan' as const, createdAt: '2026-01-01', updatedAt: '2026-01-01' }
  const manifest = { folders: [folder], fileIds: ['file-1'] }
  let body: any
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.includes('shares/recipient')) return new Response(JSON.stringify({publicKey: uint8ToBase64(recipient.publicKey)}), {status: 200})
    if (url.includes(`folder-shares/${folderId}`)) { body = JSON.parse(String(init?.body)); return new Response('{}', {status: 200}) }
    if (url.endsWith('folder-shares/received')) return new Response(JSON.stringify({shares: [{folderId, ownerEmail: 'owner@example.com', wrappedKey: body.wrappedKey, manifest: body.manifest}]}), {status: 200})
    throw new Error(`Unexpected request: ${url}`)
  })
  await grantFolderManifest('owner-token', folderId, ' RECIPIENT@example.com ', manifest)
  expect(body.email).toBe('recipient@example.com')
  expect(JSON.stringify(body)).not.toContain('Private folder')
  expect(JSON.stringify(body)).not.toContain('file-1')
  setSessionPrivateKey(recipient.privateKey)
  const received = await fetchReceivedFolderManifests('recipient-token')
  expect(received[0].manifest).toEqual(manifest)
  zeroFill(recipient.privateKey)
})

it('wraps file access for the intended recipient and removes only the folder grant', async () => {
  const owner = await generateIdentity(), recipient = await generateIdentity(), stranger = await generateIdentity()
  const folderId = crypto.randomUUID(), fileId = crypto.randomUUID()
  const fileKey = crypto.getRandomValues(new Uint8Array(32))
  const ownerEnvelope = serializeWrappedKey(await wrapDekForRecipient(fileKey, owner.publicKey, fileId))
  let grant: any
  let removal: any
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.includes('shares/recipient')) return new Response(JSON.stringify({ publicKey: uint8ToBase64(recipient.publicKey) }))
    if (url.endsWith(`files/${fileId}/download`)) return new Response(JSON.stringify({ wrappedKey: ownerEnvelope }))
    if (url.endsWith(`folder-shares/${folderId}/files/${fileId}`)) {
      if (init?.method === 'POST') grant = JSON.parse(String(init.body))
      if (init?.method === 'DELETE') removal = JSON.parse(String(init.body))
      return new Response('{}')
    }
    throw new Error(`Unexpected request: ${url}`)
  })
  setSessionPrivateKey(owner.privateKey)
  await grantFolderFile('token', folderId, fileId, ' RECIPIENT@example.com ', 'folder-envelope')
  expect(grant.email).toBe('recipient@example.com')
  const opened = await unwrapDek(recipient.privateKey, deserializeWrappedKey(grant.wrappedKey), fileId)
  expect(opened).toEqual(fileKey)
  await expect(unwrapDek(stranger.privateKey, deserializeWrappedKey(grant.wrappedKey), fileId)).rejects.toThrow()
  await revokeFolderFile('token', folderId, fileId, ' RECIPIENT@example.com ')
  expect(removal).toEqual({ email: 'recipient@example.com' })
  zeroFill(opened); zeroFill(fileKey); zeroFill(recipient.privateKey); zeroFill(stranger.privateKey)
})

it('reports a rejected file grant instead of claiming success', async () => {
  const owner = await generateIdentity(), recipient = await generateIdentity(), fileId = crypto.randomUUID()
  const key = crypto.getRandomValues(new Uint8Array(32))
  const envelope = serializeWrappedKey(await wrapDekForRecipient(key, owner.publicKey, fileId))
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    if (String(input).includes('shares/recipient')) return new Response(JSON.stringify({ publicKey: uint8ToBase64(recipient.publicKey) }))
    if (String(input).endsWith('/download')) return new Response(JSON.stringify({ wrappedKey: envelope }))
    return new Response(JSON.stringify({ error: 'Access changed. Please retry.' }), { status: 409 })
  })
  setSessionPrivateKey(owner.privateKey)
  await expect(grantFolderFile('token', crypto.randomUUID(), fileId, 'recipient@example.com', 'folder-envelope')).rejects.toThrow('Access changed. Please retry.')
  zeroFill(key); zeroFill(recipient.privateKey)
})

it('uses the folder access check for a shared file and does not fall back after denial', async () => {
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: 'Access denied' }), { status: 403 }))
  await expect(getDecryptedFileBuffer('token', 'file-id', 'file', new Uint8Array(), 'owner', undefined, undefined, undefined, 'folder-id')).rejects.toThrow('Access denied')
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(String(fetchMock.mock.calls[0][0])).toContain('files/file-id/download?folderId=folder-id')
})

it('opens folder file metadata and file content only through the recipient envelope', async () => {
  const owner = await generateIdentity(), recipient = await generateIdentity(), stranger = await generateIdentity()
  const fileId = crypto.randomUUID(), folderId = crypto.randomUUID(), ownerEmail = 'owner@example.com'
  const ownerId = deriveDeterministicUUID(ownerEmail)
  const encrypted = await encryptFile(new TextEncoder().encode('private content').buffer as ArrayBuffer, 'private.txt', owner.publicKey, fileId, ownerId)
  const encryptedMetadata = await encryptMetadata({ fileName: 'private.txt', mimeType: 'text/plain', originalSize: 15, compressed: encrypted.compressed }, encrypted.dek, fileId, ownerId)
  const envelope = serializeWrappedKey(await wrapDekForRecipient(encrypted.dek, recipient.publicKey, fileId))
  const share = { folderId, ownerEmail, manifest: { folders: [], fileIds: [fileId] } }
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ fileId, fileSize: encrypted.blob.length, encryptedMetadata, wrappedKey: envelope })))
  setSessionPrivateKey(recipient.privateKey)
  const record = await fetchFolderFileRecord('token', share, fileId)
  expect(record.fileName).toBe('private.txt')
  const opened = await decryptFile(encrypted.blob, recipient.privateKey, fileId, ownerId, deserializeWrappedKey(envelope))
  expect(new TextDecoder().decode(opened.plaintext)).toBe('private content')
  await expect(decryptFile(encrypted.blob, stranger.privateKey, fileId, ownerId, deserializeWrappedKey(envelope))).rejects.toThrow()
  await expect(fetchFolderFileRecord('token', share, crypto.randomUUID())).rejects.toThrow('not in this shared folder')
  zeroFill(encrypted.dek); zeroFill(opened.dek); zeroFill(owner.privateKey); zeroFill(stranger.privateKey)
})
