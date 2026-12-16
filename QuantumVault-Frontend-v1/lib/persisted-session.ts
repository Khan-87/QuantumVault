import { base64ToUint8, uint8ToBase64, zeroFill } from './crypto'
import { clearSessionPrivateKey, sessionPrivateKey, setSessionPrivateKey } from './session-keys'
import { clearVaultState, initializeVaultState } from './vault-state'

const storageKey = 'qv-tab-session-v1'
export type PersistedUserSession = { token: string; email: string; kyberPublicKey: Uint8Array }
let restoring: Promise<PersistedUserSession | null> | null = null
let generation = 0

export function clearPersistedSession(): void {
  generation++
  try { sessionStorage.removeItem(storageKey) } catch { /* Storage can be disabled. */ }
}

/** Tab storage survives a refresh, but is cleared when the tab closes or the user signs out. */
export function persistSession(session: PersistedUserSession): void {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify({
      token: session.token, email: session.email,
      publicKey: uint8ToBase64(session.kyberPublicKey),
      privateKey: uint8ToBase64(sessionPrivateKey()),
    }))
  } catch { clearPersistedSession() }
}

/** Load and validate the session against the server before unlocking the vault. */
export function restorePersistedSession(): Promise<PersistedUserSession | null> {
  if (restoring) return restoring
  const expected = generation
  restoring = (async () => {
    let privateKey: Uint8Array | undefined
    let unlocked = false
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null')
      if (!saved) return null
      if (typeof saved.token !== 'string' || typeof saved.email !== 'string' || typeof saved.publicKey !== 'string' || typeof saved.privateKey !== 'string') throw new Error('Invalid saved session')
      privateKey = base64ToUint8(saved.privateKey)
      const publicKey = base64ToUint8(saved.publicKey)
      if (!privateKey.length || !publicKey.length) throw new Error('Invalid saved session')
      await initializeVaultState(saved.email, privateKey, saved.token)
      if (generation !== expected) return null
      setSessionPrivateKey(privateKey)
      unlocked = true
      return { token: saved.token, email: saved.email, kyberPublicKey: publicKey }
    } catch {
      if (generation === expected) clearPersistedSession()
      return null
    } finally {
      if (!unlocked) {
        if (privateKey) zeroFill(privateKey)
        if (generation === expected) { clearSessionPrivateKey(); clearVaultState() }
      }
    }
  })().finally(() => { restoring = null })
  return restoring
}
