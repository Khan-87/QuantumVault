import { describe, expect, it } from 'vitest'
import { generateIdentity } from './crypto'
import { decryptFolderManifest, encryptFolderManifest, newFolderShareKey, unwrapFolderShareKey, wrapFolderShareKey, zeroFill } from './folder-share-crypto'

describe('encrypted shared folder manifests', () => {
  it('allows the recipient to open updates, but not another user or another folder', async () => {
    const folderId = crypto.randomUUID()
    const recipient = await generateIdentity(), stranger = await generateIdentity()
    const key = newFolderShareKey()
    const envelope = await wrapFolderShareKey(folderId, key, recipient.publicKey)
    const received = await unwrapFolderShareKey(folderId, envelope, recipient.privateKey)
    const first = await encryptFolderManifest(folderId, key, { files: ['one'] })
    const updated = await encryptFolderManifest(folderId, key, { files: ['one', 'two'] })
    expect(first.nonce).not.toEqual(updated.nonce)
    expect(await decryptFolderManifest(folderId, received, first)).toEqual({ files: ['one'] })
    expect(await decryptFolderManifest(folderId, received, updated)).toEqual({ files: ['one', 'two'] })
    await expect(unwrapFolderShareKey(folderId, envelope, stranger.privateKey)).rejects.toThrow()
    await expect(decryptFolderManifest(crypto.randomUUID(), received, first)).rejects.toThrow()
    await expect(decryptFolderManifest(folderId, received, { ...first, ciphertext: updated.ciphertext })).rejects.toThrow()
    zeroFill(key); zeroFill(received); zeroFill(recipient.privateKey); zeroFill(stranger.privateKey)
  })
})
