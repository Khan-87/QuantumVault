import { base64ToUint8, uint8ToBase64 } from './crypto'

// Only the encrypted snapshot is sent to the server. Decrypted state is memory-only.
let activeEmail = ''
let values: Record<string, unknown> = {}
let revision = 0
let key: CryptoKey | null = null
let token = ''
let generation = 0
let tail = Promise.resolve()
let failure: string | null = null
let dirty = false
let conflicted = false
const encoder = new TextEncoder()
const endpoint = `${process.env.NEXT_PUBLIC_API_URL || ''}vault-state`
const headers = () => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' })
const legacyKeys = (email: string) => [`qv_folders_${email}`, `qv_file_folder_map_${email}`, `qv_trash_${email}`]
function announce() {
  window.dispatchEvent(new CustomEvent('qv-vault-sync', { detail: { error: failure, pending: dirty } }))
}
export function clearVaultState() {
  generation++; activeEmail = ''; values = {}; key = null; token = ''; revision = 0
  failure = null; dirty = false; conflicted = false; tail = Promise.resolve()
}
export async function initializeVaultState(email: string, privateKey: Uint8Array, sessionToken: string) {
  clearVaultState()
  const currentGeneration = generation
  email = email.trim().toLowerCase()
  const material = await crypto.subtle.importKey('raw', privateKey, 'HKDF', false, ['deriveKey'])
  const derived = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: encoder.encode(email), info: encoder.encode('QV-vault-organization-v1') }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  const response = await fetch(endpoint, { headers: { Authorization: `Bearer ${sessionToken}` } })
  if (!response.ok) throw new Error('Could not load encrypted folders and trash. Please retry signing in.')
  const data = await response.json()
  let loaded: Record<string, unknown> = {}
  if (data.encryptedState) {
    const bytes = base64ToUint8(data.encryptedState)
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: encoder.encode(email) }, derived, bytes.slice(12))
    loaded = JSON.parse(new TextDecoder().decode(plaintext))
    if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) throw new Error('Invalid vault organization')
  } else if (data.legacyMigrationAllowed !== false) {
    for (const storageKey of legacyKeys(email)) {
      const old = localStorage.getItem(storageKey)
      if (old) loaded[storageKey] = JSON.parse(old)
    }
  }
  if (generation !== currentGeneration) throw new Error('Session changed')
  activeEmail = email; key = derived; token = sessionToken; values = loaded; revision = data.revision
  if (!data.encryptedState && Object.keys(loaded).length) {
    dirty = true
    await persist()
    if (failure) throw new Error(failure)
  }
  // Only remove local legacy copies after successful encrypted migration.
  if (!data.encryptedState) for (const storageKey of legacyKeys(email)) localStorage.removeItem(storageKey)
}
/** Use a replacement session token, e.g. after a password change ended other sessions. */
export function replaceVaultStateToken(sessionToken: string): void {
  if (key) token = sessionToken
}
export function readVaultValue<T>(storageKey: string, fallback: T): T {
  return structuredClone((values[storageKey] as T) ?? fallback)
}
export function writeVaultValue(storageKey: string, value: unknown): void {
  if (!key || !activeEmail || !storageKey.endsWith(`_${activeEmail}`)) throw new Error('Vault is locked')
  if (conflicted) throw new Error('Another device changed this vault. Sign in again to reload.')
  values[storageKey] = structuredClone(value)
  dirty = true
  announce()
  const expected = generation
  tail = tail.then(async () => { if (expected === generation) await persist() })
}
async function persist(confirmFileId?: string) {
  if (!key || (!dirty && !confirmFileId) || conflicted) return
  const expected = generation
  const serialized = JSON.stringify(values)
  const capturedKey = key, capturedEmail = activeEmail, capturedHeaders = headers(), capturedRevision = revision
  try {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(capturedEmail) }, capturedKey, encoder.encode(serialized)))
    const bytes = new Uint8Array(12 + encrypted.length); bytes.set(iv); bytes.set(encrypted, 12)
    const encryptedState = uint8ToBase64(bytes)
    if (encryptedState.length > 200000) throw new Error('Folder and trash metadata is too large. Restore or remove some trash entries.')
    if (expected !== generation) return
    const url = confirmFileId ? `${process.env.NEXT_PUBLIC_API_URL || ''}files/${encodeURIComponent(confirmFileId)}/confirm` : endpoint
    const response = await fetch(url, { method: confirmFileId ? 'POST' : 'PUT', headers: capturedHeaders, body: JSON.stringify(confirmFileId ? {vault: {encryptedState, revision: capturedRevision}} : { encryptedState, revision: capturedRevision }) })
    if (expected !== generation) return
    if (!response.ok) {
      if (response.status === 409) conflicted = true
      throw new Error((await response.json()).error || 'Could not save folders and trash')
    }
    const result = await response.json()
    if (!Number.isSafeInteger(result.revision) || result.revision !== capturedRevision + 1) {
      throw new Error('Server did not confirm the folder save. Reload before continuing.')
    }
    revision = result.revision
    failure = null
    dirty = JSON.stringify(values) !== serialized
    // Legacy copies are removed only once the cloud save succeeds.
    for (const storageKey of legacyKeys(capturedEmail)) localStorage.removeItem(storageKey)
  } catch (error) {
    if (expected !== generation) return
    failure = error instanceof Error ? error.message : 'Vault changes are not saved'
    // An ambiguous confirmation may have committed both records. Reload before
    // any further snapshot write instead of overwriting that committed state.
    if (confirmFileId) conflicted = true
  }
  if (expected === generation) announce()
}
export async function flushVaultState(): Promise<void> {
  tail = tail.then(() => persist())
  await tail
  if (failure || dirty) throw new Error(failure || 'Vault changes are still saving')
}

/** Revision of the encrypted snapshot currently loaded by this browser. */
export function vaultStateRevision(): number {
  if (!key || !activeEmail || dirty || conflicted || failure) throw new Error('Save folder changes before sharing.')
  return revision
}

/** Serialize folder preparation and upload confirmation with every vault save. */
export async function confirmUploadInVault(fileId: string, prepare: () => void): Promise<void> {
  const expected = generation
  const operation = tail.then(async () => {
    if (expected !== generation || !key || conflicted) throw new Error('Reload your vault before completing this upload.')
    prepare()
    await persist(fileId)
    if (expected !== generation || failure || conflicted) throw new Error(failure || 'Session changed during upload')
  })
  tail = operation.catch(() => {})
  await operation
}
