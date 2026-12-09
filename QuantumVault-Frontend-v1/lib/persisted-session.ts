import { base64ToUint8, uint8ToBase64, zeroFill } from './crypto'
import { sessionPrivateKey, setSessionPrivateKey } from './session-keys'
import { clearVaultState, initializeVaultState } from './vault-state'

const storageKey = 'qv-tab-session-v1'
export type PersistedUserSession = { token: string; email: string; kyberPublicKey: Uint8Array }

// The server still validates the token; this only avoids restoring an expired session.
function expiry(token: string): number {
  try {
    const body = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const payload = JSON.parse(atob(body))
    return typeof payload.exp === 'number' && Number.isFinite(payload.exp) ? payload.exp * 1000 : 0
  } catch { return 0 }
}

export function clearPersistedSession(): void {
  try { sessionStorage.removeItem(storageKey) } catch { /* Storage can be disabled. */ }
}

export function persistSession(session: PersistedUserSession): void {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify({
      token: session.token, email: session.email,
      publicKey: uint8ToBase64(session.kyberPublicKey),
      privateKey: uint8ToBase64(sessionPrivateKey()),
    }))
  } catch { /* Sign-in still works if browser storage is unavailable. */ }
}

let restoring: Promise<PersistedUserSession | null> | null = null
export function restorePersistedSession(): Promise<PersistedUserSession | null> {
  if (!restoring) restoring = restore().finally(() => { restoring = null })
  return restoring
}

async function restore(): Promise<PersistedUserSession | null> {
  let saved: {token: string; email: string; publicKey: string; privateKey: string}
  try {
    const raw = sessionStorage.getItem(storageKey)
    if (!raw) return null
    saved = JSON.parse(raw)
    if (typeof saved.token !== 'string' || typeof saved.email !== 'string' || !saved.email ||
        typeof saved.publicKey !== 'string' || typeof saved.privateKey !== 'string' || expiry(saved.token) <= Date.now()) {
      clearPersistedSession(); return null
    }
  } catch { clearPersistedSession(); return null }

  let privateKey: Uint8Array | undefined
  try {
    privateKey = base64ToUint8(saved.privateKey)
    const kyberPublicKey = base64ToUint8(saved.publicKey)
    if (!privateKey.length || !kyberPublicKey.length) throw new Error('Invalid saved session')
    await initializeVaultState(saved.email, privateKey, saved.token)
    setSessionPrivateKey(privateKey)
    return { token: saved.token, email: saved.email, kyberPublicKey }
  } catch {
    if (privateKey) zeroFill(privateKey)
    clearVaultState()
    // Keep an unexpired session on transient network failures so a reload can retry.
    return null
  }
}
