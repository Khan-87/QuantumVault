"use client"

import { base64ToUint8, createPrivateKeyBackup, DEFAULT_ARGON2_PARAMS, deriveWrappingKey, verifyKeyPair, zeroFill } from './crypto'
import { createRecoveryBackup, deriveRecoveryVerifier, openRecoveryBackup, type RecoveryBackup } from './recovery-key'
import { passwordPolicyError } from './password-policy'

const API_URL = process.env.NEXT_PUBLIC_API_URL || ''

async function post(path: string, body: object, token?: string): Promise<any> {
  const response = await fetch(`${API_URL}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
  })
  if (!response.ok) {
    let message = 'Recovery is unavailable. Please try again.'
    try { message = (await response.json()).error || message } catch { /* use safe fallback */ }
    throw new Error(message)
  }
  return response.json()
}

/** Never send recoveryKey or the decrypted private key to the service. */
export async function setupRecovery(token: string, email: string, currentPassword: string, recoveryKey: string, privateKey: Uint8Array): Promise<void> {
  const { fetchUserSalt } = await import('./api')
  const account = await fetchUserSalt(email)
  if (!account) throw new Error('Could not load account parameters')
  const current = await deriveWrappingKey(currentPassword, account.salt, account.argon2Params || DEFAULT_ARGON2_PARAMS)
  const backup = await createRecoveryBackup(privateKey, recoveryKey, email)
  const recoveryVerifier = await deriveRecoveryVerifier(recoveryKey, email)
  await post('auth/setup-recovery', { currentAuthHash: current.authKey, recoveryVerifier, backup }, token)
}

export async function requestRecoveryCode(email: string): Promise<void> {
  await post('auth/request-verification', { email: email.trim().toLowerCase(), purpose: 'recover-password' })
}

export async function resetPasswordWithRecovery(email: string, code: string, recoveryKey: string, newPassword: string): Promise<void> {
  const normalized = email.trim().toLowerCase()
  const error = passwordPolicyError(newPassword)
  if (error) throw new Error(error)
  if (!/^\d{8}$/.test(code)) throw new Error('Enter the 8-digit verification code.')
  const recoveryVerifier = await deriveRecoveryVerifier(recoveryKey, normalized)
  const common = { email: normalized, code, recoveryVerifier }
  const result = await post('auth/recover-password', { ...common, action: 'unlock' }) as { backup: RecoveryBackup; kyberPublicKey: string }
  let privateKey: Uint8Array | undefined
  try {
    try { privateKey = await openRecoveryBackup(result.backup, recoveryKey, normalized) }
    catch { throw new Error('The recovery key could not unlock this account.') }
    if (!await verifyKeyPair(base64ToUint8(result.kyberPublicKey), privateKey)) throw new Error('The recovered account key is invalid.')
    const salt = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
    const next = await deriveWrappingKey(newPassword, salt, DEFAULT_ARGON2_PARAMS)
    const backup = await createPrivateKeyBackup(privateKey, next.wrappingKey)
    await post('auth/recover-password', { ...common, action: 'reset', authHash: next.authKey, salt, encryptedPrivateKey: backup.backup, privateKeyNonce: backup.nonce, argon2Params: DEFAULT_ARGON2_PARAMS })
  } finally { if (privateKey) zeroFill(privateKey) }
}

export async function setupSessionRecovery(token: string, email: string, password: string, key: string) {
  const { sessionPrivateKey } = await import('./session-keys')
  await setupRecovery(token, email, password, key, sessionPrivateKey())
}

export async function recoveryStatus(token: string): Promise<{ enabled: boolean }> {
  return post('auth/setup-recovery', { action: 'status' }, token)
}
