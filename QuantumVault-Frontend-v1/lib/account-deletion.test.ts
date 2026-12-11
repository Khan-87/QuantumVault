import { beforeEach, afterEach, expect, it, vi } from 'vitest'
vi.mock('./api', () => ({ fetchUserSalt: vi.fn(async (..._args: any[]) => ({salt:'salt'})) }))
vi.mock('./crypto', () => ({ DEFAULT_ARGON2_PARAMS:{}, deriveWrappingKey: vi.fn(async (..._args: any[]) => ({authKey:'derived-auth'})) }))
vi.mock('./persisted-session', () => ({clearPersistedSession:vi.fn()}))
vi.mock('./session-keys', () => ({clearSessionPrivateKey:vi.fn()}))
vi.mock('./vault-state', () => ({clearVaultState:vi.fn()}))
import { requestDeletionCode, verifyDeletionCode, startAccountDeletion } from './account-deletion'
import { clearPersistedSession } from './persisted-session'
import { clearSessionPrivateKey } from './session-keys'
import { clearVaultState } from './vault-state'
beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.unstubAllGlobals())
it('sends only the derived authentication hash, never the entered password', async () => {
 const fetcher=vi.fn(async (..._args: any[]) => ({ok:true,json:async()=>({})}));vi.stubGlobal('fetch',fetcher)
 await requestDeletionCode('session','person@example.com','private password')
 const body=String(fetcher.mock.calls[0][1].body)
 expect(body).toContain('derived-auth');expect(body).not.toContain('private password')
})
it('verifies a code without starting deletion', async () => {
 const fetcher=vi.fn(async (..._args: any[]) => ({ok:true,json:async()=>({verified:true})}));vi.stubGlobal('fetch',fetcher)
 await verifyDeletionCode('session','12345678')
 expect(fetcher).toHaveBeenCalledTimes(1);expect(fetcher.mock.calls[0][0]).toContain('verify-account-deletion')
 expect(clearPersistedSession).not.toHaveBeenCalled()
})
it('clears local sessions and keys only after the backend accepts deletion', async () => {
 vi.stubGlobal('fetch',vi.fn(async (..._args: any[]) => ({ok:true,json:async()=>({status:'pending'})})))
 await startAccountDeletion('session')
 expect(clearPersistedSession).toHaveBeenCalledTimes(1);expect(clearSessionPrivateKey).toHaveBeenCalledTimes(1);expect(clearVaultState).toHaveBeenCalledTimes(1)
})
it('keeps session available for an idempotent retry after a failed response', async () => {
 vi.stubGlobal('fetch',vi.fn(async (..._args: any[]) => ({ok:false,json:async()=>({error:'retry'})})))
 await expect(startAccountDeletion('session')).rejects.toThrow('retry')
 expect(clearPersistedSession).not.toHaveBeenCalled()
})

it('explains when the connected server does not support deletion verification', async () => {
 vi.stubGlobal('fetch',vi.fn(async (..._args: any[]) => ({ok:false,json:async()=>({error:'Enter a valid email address.'})})))
 await expect(requestDeletionCode('session','person@example.com','private password')).rejects.toThrow('Account deletion is not available on the connected server yet')
 expect(clearPersistedSession).not.toHaveBeenCalled()
})
it('preserves actual incorrect password errors', async () => {
 vi.stubGlobal('fetch',vi.fn(async (..._args: any[]) => ({ok:false,json:async()=>({error:'Current password is incorrect.'})})))
 await expect(requestDeletionCode('session','person@example.com','wrong password')).rejects.toThrow('Current password is incorrect.')
})
