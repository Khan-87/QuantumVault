import { createRecoveryBackup, deriveRecoveryVerifier } from './recovery-key'
import { fetchUserSalt, loginUser, registerUser, type CompleteSigninChallenge } from './api'
import { generateIdentity, deriveWrappingKey, createPrivateKeyBackup, restorePrivateKey, verifyKeyPair, DEFAULT_ARGON2_PARAMS, uint8ToBase64, base64ToUint8, zeroFill } from './crypto'
import { initializeVaultState, clearVaultState } from './vault-state'
import { setSessionPrivateKey } from './session-keys'
import { saveProfile } from './profile'
import { passwordPolicyError } from './password-policy'

export async function openVaultSession(email: string, password: string, registration?: { firstName: string; lastName: string; verificationCode: string; recoveryKey: string }, completeChallenge?: CompleteSigninChallenge) {
  email = email.trim().toLowerCase()
  let privateKey: Uint8Array | undefined
  let opened = false
  try {
    let token: string, publicKey: Uint8Array
    if (registration) {
      const error = passwordPolicyError(password)
      if (error) throw new Error(error)
      const salt = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
      // Sequential so a failed derivation cannot orphan a generated private key.
      const derived = await deriveWrappingKey(password, salt, DEFAULT_ARGON2_PARAMS)
      const identity = await generateIdentity()
      privateKey = identity.privateKey; publicKey = identity.publicKey
      const backup = await createPrivateKeyBackup(privateKey, derived.wrappingKey)
      const result = await registerUser(email, derived.authKey, salt, uint8ToBase64(publicKey), backup.backup, backup.nonce, DEFAULT_ARGON2_PARAMS, registration.verificationCode, registration.firstName, registration.lastName, await createRecoveryBackup(privateKey, registration.recoveryKey, email), await deriveRecoveryVerifier(registration.recoveryKey, email))
      token = result.token
    } else {
      const salt = await fetchUserSalt(email)
      if (!salt) throw new Error('Invalid email or password')
      const derived = await deriveWrappingKey(password, salt.salt, salt.argon2Params || DEFAULT_ARGON2_PARAMS)
      const result = await loginUser(email, derived.authKey, completeChallenge)
      privateKey = await restorePrivateKey(result.encryptedPrivateKey, result.privateKeyNonce, derived.wrappingKey)
      publicKey = base64ToUint8(result.kyberPublicKey)
      if (!await verifyKeyPair(publicKey, privateKey)) throw new Error('Account identity backup is inconsistent')
      token = result.token
    }
    await initializeVaultState(email, privateKey, token)
    if (registration) {
      try { await saveProfile(email, registration) } catch { /* The account exists; allow sign-in and retry profile saving. */ }
    }
    setSessionPrivateKey(privateKey)
    opened = true
    return { token, email, kyberPublicKey: publicKey }
  } finally {
    if (!opened) { if (privateKey) zeroFill(privateKey); clearVaultState() }
  }
}
