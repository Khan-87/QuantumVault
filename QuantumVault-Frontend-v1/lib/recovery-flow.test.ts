import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateIdentity, uint8ToBase64, deriveWrappingKey, restorePrivateKey } from './crypto'
import { createRecoveryBackup, generateRecoveryKey } from './recovery-key'
import { resetPasswordWithRecovery } from './recovery-flow'

afterEach(() => vi.unstubAllGlobals())
describe('browser recovery', () => {
  it('keeps recovery and private keys in browser and rewraps the same identity', async () => {
    const email = 'person@example.com', code = '12345678', recoveryKey = generateRecoveryKey()
    const identity = await generateIdentity()
    const recoveryBackup = await createRecoveryBackup(identity.privateKey, recoveryKey, email)
    const requests: any[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)); requests.push(body)
      return { ok: true, json: async () => body.action === 'unlock' ? { backup: recoveryBackup, kyberPublicKey: uint8ToBase64(identity.publicKey) } : { success: true } }
    }))
    await resetPasswordWithRecovery(email, code, recoveryKey, 'StrongPassword9!')
    expect(requests.map(request => request.action)).toEqual(['unlock', 'reset'])
    expect(JSON.stringify(requests)).not.toContain(recoveryKey)
    expect(JSON.stringify(requests)).not.toContain(uint8ToBase64(identity.privateKey))
    const reset = requests[1]
    const derived = await deriveWrappingKey('StrongPassword9!', reset.salt, reset.argon2Params)
    const restored = await restorePrivateKey(reset.encryptedPrivateKey, reset.privateKeyNonce, derived.wrappingKey)
    expect(restored).toEqual(identity.privateKey)
  })
  it('does not send a reset when the recovery key cannot decrypt the backup', async () => {
    const identity = await generateIdentity(), backup = await createRecoveryBackup(identity.privateKey, generateRecoveryKey(), 'person@example.com')
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ backup, kyberPublicKey: uint8ToBase64(identity.publicKey) }) }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(resetPasswordWithRecovery('person@example.com', '12345678', generateRecoveryKey(), 'StrongPassword9!')).rejects.toThrow('could not unlock')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
