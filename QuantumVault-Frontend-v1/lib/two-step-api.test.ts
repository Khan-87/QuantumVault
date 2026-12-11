import { afterEach, expect, it, vi } from 'vitest'
import { loginUser, verifySigninCode, twoStepSettings } from './api'
afterEach(() => vi.restoreAllMocks())
const result = {token: 'session', email: 'person@example.com', encryptedPrivateKey: 'encrypted', privateKeyNonce: 'nonce', kyberPublicKey: 'public'}
it('does not resolve a sign-in until the challenge callback completes', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({requiresTwoFactor:true,challengeId:'challenge',expiresIn:600})))
  let finish: (value: typeof result) => void = () => {}
  const complete = vi.fn(() => new Promise<typeof result>(resolve => {finish=resolve}))
  let resolved = false
  const pending = loginUser('person@example.com','auth-hash',complete).then(value => {resolved=true; return value})
  await vi.waitFor(() => expect(complete).toHaveBeenCalled())
  expect(resolved).toBe(false)
  finish(result)
  expect(await pending).toEqual(result)
})
it('sends only challenge and code on the second sign-in step', async () => {
  const fetchMock=vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(JSON.stringify(result)))
  await verifySigninCode('challenge','12345678')
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({action:'verify',challengeId:'challenge',code:'12345678'})
})
it('fails safely when a caller does not handle required verification', async () => {
  vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(JSON.stringify({requiresTwoFactor:true})))
  await expect(loginUser('person@example.com','hash')).rejects.toThrow('two-step verification')
})
it('binds password reauthentication to the existing session', async () => {
  const fetchMock=vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(JSON.stringify(result)))
  await loginUser('person@example.com','hash',undefined,'existing-session')
  expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({Authorization:'Bearer existing-session'})
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).action).toBe('reauthenticate')
})
it('surfaces unavailable backend without presenting a successful settings change', async () => {
  vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response('{}',{status:403}))
  await expect(twoStepSettings('token',{action:'confirm'})).rejects.toThrow('not available')
})
it('sends the authenticator code alongside the email code when both methods are required', async () => {
  const fetchMock=vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(JSON.stringify(result)))
  await verifySigninCode('challenge','12345678','654321')
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({action:'verify',challengeId:'challenge',code:'12345678',authenticatorCode:'654321'})
})
it('sends a backup code for authenticator-only verification without inventing an email code', async () => {
  const fetchMock=vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(JSON.stringify(result)))
  await verifySigninCode('challenge','','ABCDE-F0123-45678-9ABCD')
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({action:'verify',challengeId:'challenge',code:'',authenticatorCode:'ABCDE-F0123-45678-9ABCD'})
})
