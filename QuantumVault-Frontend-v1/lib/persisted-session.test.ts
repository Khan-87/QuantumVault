import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearPersistedSession, persistSession, restorePersistedSession } from './persisted-session'

describe('in-memory vault session', () => {
  let data: Map<string, string>
  beforeEach(() => {
    data = new Map()
    vi.stubGlobal('sessionStorage', { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value), removeItem: (key: string) => data.delete(key) })
  })
  afterEach(() => vi.unstubAllGlobals())
  it('does not save a token or key after sign-in', () => {
    persistSession({token:'synthetic-token', email:'test@example.invalid', kyberPublicKey:new Uint8Array([1, 2, 3])})
    expect(data.size).toBe(0)
  })
  it('deletes old sessions containing private keys rather than restoring them on reload', async () => {
    data.set('qv-tab-session-v1', JSON.stringify({token:'synthetic-token', privateKey:'synthetic-private-key'}))
    expect(await restorePersistedSession()).toBeNull()
    expect(data.size).toBe(0)
  })
  it('clears an older session on sign-out', () => {
    data.set('qv-tab-session-v1', 'legacy')
    clearPersistedSession()
    expect(data.size).toBe(0)
  })
  it('allows sign-in when browser storage is unavailable', async () => {
    vi.stubGlobal('sessionStorage', {removeItem: () => {throw new Error('unavailable')}})
    expect(await restorePersistedSession()).toBeNull()
    expect(() => persistSession({token:'', email:'', kyberPublicKey:new Uint8Array()})).not.toThrow()
  })
})
