import { base64ToUint8, deserializeWrappedKey, serializeWrappedKey, uint8ToBase64, unwrapDek, wrapDekForRecipient, zeroFill } from './crypto'

/** A versioned, authenticated encrypted folder manifest. */
export interface EncryptedFolderManifest {
  version: 1
  nonce: string
  ciphertext: string
}

const encoder = new TextEncoder()
const additionalData = (folderId: string) => encoder.encode(`QuantumVault:folder-manifest:v1:${folderId}`)

export function newFolderShareKey(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(32))
}

export async function encryptFolderManifest(folderId: string, keyBytes: Uint8Array, manifest: unknown): Promise<EncryptedFolderManifest> {
  if (!folderId || keyBytes.length !== 32) throw new Error('Invalid folder sharing key')
  const serialized = JSON.stringify(manifest)
  if (serialized === undefined) throw new Error('Invalid folder manifest')
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await crypto.subtle.importKey('raw', new Uint8Array(keyBytes), 'AES-GCM', false, ['encrypt'])
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: additionalData(folderId) }, key, encoder.encode(serialized))
  return { version: 1, nonce: uint8ToBase64(iv), ciphertext: uint8ToBase64(new Uint8Array(ciphertext)) }
}

export async function decryptFolderManifest<T>(folderId: string, keyBytes: Uint8Array, manifest: EncryptedFolderManifest): Promise<T> {
  if (!folderId || keyBytes.length !== 32 || manifest.version !== 1) throw new Error('Invalid folder manifest')
  const iv = base64ToUint8(manifest.nonce)
  if (iv.length !== 12) throw new Error('Invalid folder manifest')
  const key = await crypto.subtle.importKey('raw', new Uint8Array(keyBytes), 'AES-GCM', false, ['decrypt'])
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(iv), additionalData: additionalData(folderId) }, key, new Uint8Array(base64ToUint8(manifest.ciphertext)))
  return JSON.parse(new TextDecoder().decode(plaintext)) as T
}

export async function wrapFolderShareKey(folderId: string, keyBytes: Uint8Array, recipientPublicKey: Uint8Array): Promise<string> {
  return serializeWrappedKey(await wrapDekForRecipient(keyBytes, recipientPublicKey, folderId))
}

export async function unwrapFolderShareKey(folderId: string, wrappedKey: string, recipientPrivateKey: Uint8Array): Promise<Uint8Array> {
  return unwrapDek(recipientPrivateKey, deserializeWrappedKey(wrappedKey), folderId)
}

export { zeroFill }
