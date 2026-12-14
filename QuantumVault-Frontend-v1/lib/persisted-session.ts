/** Legacy tab-session cleanup. The vault identity and token now remain in memory. */
const legacyStorageKey = 'qv-tab-session-v1'
export type PersistedUserSession = { token: string; email: string; kyberPublicKey: Uint8Array }

export function clearPersistedSession(): void {
  try { sessionStorage.removeItem(legacyStorageKey) } catch { /* Storage can be disabled. */ }
}

/** Do not persist key material or bearer tokens across a page reload. */
export function persistSession(_session: PersistedUserSession): void {
  clearPersistedSession()
}

/** Remove sessions written by earlier versions and require a fresh sign-in. */
export async function restorePersistedSession(): Promise<PersistedUserSession | null> {
  clearPersistedSession()
  return null
}
