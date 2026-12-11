import { afterEach, expect, it, vi } from 'vitest'
import { requestVerificationCode, registerUser } from './api'

afterEach(() => vi.restoreAllMocks())
it('requests a code for the normalized email without transmitting a password', async () => {
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'))
  await requestVerificationCode(' Person@Example.com ')
  const [url, options] = fetchMock.mock.calls[0]
  expect(String(url)).toContain('auth/request-verification')
  expect(JSON.parse(String(options?.body))).toEqual({email: 'person@example.com'})
})
it('passes the verification code to registration and displays server failures', async () => {
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({error: 'Incorrect code.'}), {status: 400}))
  await expect(registerUser('person@example.com', 'hash', 'salt', 'public', 'backup', 'nonce', {t: 3, m: 65536, p: 1, dkLen: 32}, '12345678')).rejects.toThrow('Incorrect code.')
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).verificationCode).toBe('12345678')
})
it('shows the existing-account message on signup', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({error: 'Email already exists.'}), {status: 409}))
  await expect(requestVerificationCode('person@example.com')).rejects.toThrow('Email already exists.')
})
