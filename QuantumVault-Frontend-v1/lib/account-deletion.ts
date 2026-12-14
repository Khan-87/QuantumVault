"use client"
import { clearPersistedSession } from './persisted-session'
import { clearSessionPrivateKey } from './session-keys'
import { clearVaultState } from './vault-state'
import { fetchUserSalt } from './api'
import { DEFAULT_ARGON2_PARAMS, deriveWrappingKey } from './crypto'

const API_URL = process.env.NEXT_PUBLIC_API_URL || ''

async function post(path: string, token: string, body: object) {
  const response = await fetch(`${API_URL}auth/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  })
  let result: any
  try {
    result = await response.json()
  } catch {
    throw new Error('The server could not respond. Please try again.')
  }

  if (!response.ok) {
    if (path === 'request-verification' && (result.error === 'Enter a valid email address.' || result.error === 'Enter a valid email address')) {
      throw new Error('Account deletion is not available on the connected server yet. The deletion service needs to be deployed.')
    }
    throw new Error(result.error || 'Could not complete the request.')
  }
  return result
}

export async function requestDeletionCode(token: string, email: string, password: string) {
  const account = await fetchUserSalt(email)
  if (!account) throw new Error('Could not load account parameters.')
  const derived = await deriveWrappingKey(password, account.salt, account.argon2Params || DEFAULT_ARGON2_PARAMS)
  await post('request-verification', token, {purpose: 'delete-account', currentAuthHash: derived.authKey})
}

export async function verifyDeletionCode(token: string, code: string) {
  if (!/^\d{8}$/.test(code)) throw new Error('Enter the 8-digit verification code.')
  await post('verify-account-deletion', token, {code})
}

export async function cancelAccountDeletion(token: string) {
  await post('verify-account-deletion', token, {action: 'cancel'})
}

export async function startAccountDeletion(token: string) {
  const result = await post('delete-account', token, {confirm: true})
  if (result.status !== 'pending') throw new Error('Could not confirm deletion. Please try again.')
  clearPersistedSession()
  clearSessionPrivateKey()
  clearVaultState()
}
