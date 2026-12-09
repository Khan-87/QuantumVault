import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ initialize: vi.fn(), clear: vi.fn(), setKey: vi.fn(), privateKey: new Uint8Array([1, 2, 3]) }))
vi.mock('./vault-state', () => ({ initializeVaultState: mocks.initialize, clearVaultState: mocks.clear }))
vi.mock('./session-keys', () => ({ sessionPrivateKey: () => mocks.privateKey, setSessionPrivateKey: mocks.setKey }))
import { clearPersistedSession, persistSession, restorePersistedSession } from './persisted-session'

const token = (expiry: number) => `header.${btoa(JSON.stringify({ exp: expiry }))}.signature`
describe('tab session persistence', () => {
  let data: Map<string, string>
  beforeEach(() => {
    vi.clearAllMocks(); data = new Map()
    vi.stubGlobal('sessionStorage', { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value), removeItem: (key: string) => data.delete(key) })
    mocks.initialize.mockResolvedValue(undefined)
  })
  afterEach(() => vi.unstubAllGlobals())
  it('restores the vault and key after a refresh, without storing the password', async () => {
    const session = { token: token(Date.now() / 1000 + 300), email: 'owner@example.com', kyberPublicKey: new Uint8Array([4, 5]) }
    persistSession(session)
    expect([...data.values()][0]).not.toContain('password')
    expect(await restorePersistedSession()).toEqual(session)
    expect(mocks.initialize).toHaveBeenCalledWith(session.email, new Uint8Array([1, 2, 3]), session.token)
    expect(mocks.setKey).toHaveBeenCalledWith(new Uint8Array([1, 2, 3]))
  })
  it('does not restore an expired session', async () => {
    persistSession({ token: token(Date.now() / 1000 - 1), email: 'owner@example.com', kyberPublicKey: new Uint8Array([4]) })
    expect(await restorePersistedSession()).toBeNull()
    expect(mocks.initialize).not.toHaveBeenCalled()
    expect(data.size).toBe(0)
  })
  it('clears the stored session on sign-out', async () => {
    persistSession({ token: token(Date.now() / 1000 + 300), email: 'owner@example.com', kyberPublicKey: new Uint8Array([4]) })
    clearPersistedSession()
    expect(await restorePersistedSession()).toBeNull()
  })
  it('keeps the saved session for retry if the backend is temporarily unavailable', async () => {
    persistSession({ token: token(Date.now() / 1000 + 300), email: 'owner@example.com', kyberPublicKey: new Uint8Array([4]) })
    mocks.initialize.mockRejectedValueOnce(new Error('offline'))
    expect(await restorePersistedSession()).toBeNull()
    expect(data.size).toBe(1)
    expect(mocks.setKey).not.toHaveBeenCalled()
  })
})
