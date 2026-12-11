import { afterEach, expect, it, vi } from 'vitest'
import { openVaultSession } from './auth-session'
import { generateIdentity, deriveWrappingKey, createPrivateKeyBackup, uint8ToBase64 } from './crypto'
import { initializeVaultState } from './vault-state'
import { setSessionPrivateKey } from './session-keys'
import type { LoginResult } from './api'
vi.mock('./vault-state', () => ({initializeVaultState: vi.fn().mockResolvedValue(undefined), clearVaultState: vi.fn()}))
vi.mock('./session-keys', () => ({setSessionPrivateKey: vi.fn()}))
vi.mock('./profile', () => ({saveProfile: vi.fn()}))
afterEach(() => {vi.restoreAllMocks(); vi.clearAllMocks()})
it('does not open the vault before email verification and restores the same identity afterward', async () => {
  const email='person@example.com', password='TestOnlyPassword9!', salt='ab'.repeat(16)
  const params={t:1,m:8192,p:1,dkLen:32}
  const identity=await generateIdentity(), derived=await deriveWrappingKey(password,salt,params)
  const backup=await createPrivateKeyBackup(identity.privateKey,derived.wrappingKey)
  const fetchMock=vi.spyOn(globalThis,'fetch').mockResolvedValueOnce(new Response(JSON.stringify({salt,argon2Params:params})))
    .mockResolvedValueOnce(new Response(JSON.stringify({requiresTwoFactor:true,challengeId:'challenge',expiresIn:600})))
  let finish: (result: LoginResult) => void = () => {}
  const callback=vi.fn(() => new Promise<LoginResult>(resolve => {finish=resolve}))
  const pending=openVaultSession(email,password,undefined,callback)
  await vi.waitFor(() => expect(callback).toHaveBeenCalled())
  expect(initializeVaultState).not.toHaveBeenCalled(); expect(setSessionPrivateKey).not.toHaveBeenCalled()
  expect(JSON.stringify(fetchMock.mock.calls)).not.toContain(password)
  finish({email,token:'verified-session',kyberPublicKey:uint8ToBase64(identity.publicKey),encryptedPrivateKey:backup.backup,privateKeyNonce:backup.nonce})
  await expect(pending).resolves.toMatchObject({email,token:'verified-session'})
  expect(initializeVaultState).toHaveBeenCalledWith(email,identity.privateKey,'verified-session')
})
