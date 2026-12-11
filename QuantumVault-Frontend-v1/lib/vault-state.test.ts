import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { confirmUploadInVault, clearVaultState, flushVaultState, initializeVaultState, readVaultValue, writeVaultValue } from './vault-state'

describe('encrypted cloud organization', () => {
  const keyName = 'qv_folders_alice@example.com'
  let state: string | null, revision: number
  let legacy: Map<string, string>
  beforeEach(() => {
    state = null; revision = 0; legacy = new Map()
    vi.stubGlobal('window', { dispatchEvent: vi.fn() })
    vi.stubGlobal('localStorage', { getItem: (key: string) => legacy.get(key) || null, removeItem: (key: string) => legacy.delete(key) })
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        const body = JSON.parse(init.body as string)
        if (body.revision !== revision) return Response.json({ error: 'conflict' }, { status: 409 })
        state = body.encryptedState; revision++
        return Response.json({ revision })
      }
      return Response.json({ encryptedState: state, revision })
    }))
  })
  afterEach(() => { clearVaultState(); vi.unstubAllGlobals() })
  it('encrypts organization, reloads it on another session, and keeps names out of the stored data', async () => {
    const privateKey = new Uint8Array(32).fill(7)
    await initializeVaultState('alice@example.com', privateKey, 'token')
    writeVaultValue(keyName, [{ name: 'Private thesis folder' }])
    await flushVaultState()
    expect(state).toBeTruthy(); expect(state).not.toContain('Private thesis folder')
    clearVaultState()
    await initializeVaultState('alice@example.com', privateKey, 'token')
    expect(readVaultValue(keyName, [])).toEqual([{ name: 'Private thesis folder' }])
  })
  it('migrates local state only after its encrypted save succeeds', async () => {
    legacy.set(keyName, JSON.stringify([{ name: 'old folder' }]))
    await initializeVaultState('alice@example.com', new Uint8Array(32).fill(7), 'token')
    expect(legacy.has(keyName)).toBe(false)
    expect(state).toBeTruthy(); expect(state).not.toContain('old folder')
  })
  it('keeps unsaved local data when migration fails', async () => {
    legacy.set(keyName, '[{"name":"old folder"}]')
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => init?.method === 'PUT' ? Response.json({ error: 'offline' }, { status: 503 }) : Response.json({ encryptedState: null, revision: 0 })))
    await expect(initializeVaultState('alice@example.com', new Uint8Array(32).fill(7), 'token')).rejects.toThrow('offline')
    expect(legacy.has(keyName)).toBe(true)
  })
  it('rejects a conflicting remote revision rather than overwriting it', async () => {
    await initializeVaultState('alice@example.com', new Uint8Array(32).fill(7), 'token')
    revision = 1
    writeVaultValue(keyName, [{ name: 'conflict' }])
    await expect(flushVaultState()).rejects.toThrow('conflict')
    expect(state).toBeNull()
  })
  it('confirms with the encrypted folder snapshot and reloads the mapping', async () => {
    const privateKey = new Uint8Array(32).fill(7)
    await initializeVaultState('alice@example.com', privateKey, 'token')
    const request = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(init!.body as string)
      state = body.vault.encryptedState
      revision = body.vault.revision + 1
      return Response.json({revision})
    })
    vi.stubGlobal('fetch', request)
    await confirmUploadInVault('file-id', () => writeVaultValue(keyName, [{name: 'Private folder'}]))
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[0][0]).toContain('files/file-id/confirm')
    expect(state).not.toContain('Private folder')
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({encryptedState: state, revision})))
    await initializeVaultState('alice@example.com', privateKey, 'token')
    expect(readVaultValue(keyName, [])).toEqual([{name: 'Private folder'}])
  })
  it('blocks further organization writes after an ambiguous confirmation', async () => {
    await initializeVaultState('alice@example.com', new Uint8Array(32).fill(7), 'token')
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('connection lost') }))
    await expect(confirmUploadInVault('file-id', () => writeVaultValue(keyName, []))).rejects.toThrow('connection lost')
    expect(() => writeVaultValue(keyName, [])).toThrow('Another device changed')
  })

  it('rejects a response from an older server that did not save the folder snapshot', async () => {
    await initializeVaultState('alice@example.com', new Uint8Array(32).fill(7), 'token')
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({success: true})))
    await expect(confirmUploadInVault('file-id', () => writeVaultValue(keyName, []))).rejects.toThrow('Server did not confirm')
    expect(() => writeVaultValue(keyName, [])).toThrow('Another device changed')
  })

  it('keeps a replacement account empty instead of importing old browser folders', async () => {
    legacy.set(keyName, JSON.stringify([{name: 'deleted account folder'}]))
    const request = vi.fn(async () => Response.json({encryptedState:null,revision:0,legacyMigrationAllowed:false}))
    vi.stubGlobal('fetch',request)
    await initializeVaultState('alice@example.com',new Uint8Array(32).fill(8),'new-account-token')
    expect(readVaultValue(keyName,[])).toEqual([])
    expect(legacy.has(keyName)).toBe(false)
    expect(request).toHaveBeenCalledTimes(1)
    expect(state).toBeNull()
  })

})
