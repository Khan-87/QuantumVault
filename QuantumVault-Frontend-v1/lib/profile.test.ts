import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearVaultState, initializeVaultState } from './vault-state'
import { loadProfile, saveProfile } from './profile'

describe('profile', () => {
  let snapshot: string | null, revision: number
  beforeEach(() => {
    snapshot = null; revision = 0
    vi.stubGlobal('window', { dispatchEvent: vi.fn() })
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') { snapshot = JSON.parse(init.body as string).encryptedState; return Response.json({ revision: ++revision }) }
      return Response.json({ encryptedState: snapshot, revision })
    }))
  })
  afterEach(() => { clearVaultState(); vi.unstubAllGlobals() })
  it('saves a name securely and restores it in a new session', async () => {
    const secret = new Uint8Array(32).fill(7)
    await initializeVaultState('person@example.com', secret, 'token')
    await saveProfile('person@example.com', { firstName: 'Ada', lastName: 'Lovelace' })
    expect(snapshot).not.toContain('Ada')
    clearVaultState()
    await initializeVaultState('person@example.com', secret, 'token')
    expect(loadProfile('person@example.com')).toEqual({ firstName: 'Ada', lastName: 'Lovelace' })
  })
  it('rejects empty names', async () => {
    await initializeVaultState('person@example.com', new Uint8Array(32).fill(7), 'token')
    await expect(saveProfile('person@example.com', { firstName: '', lastName: 'Name' })).rejects.toThrow()
  })
})
