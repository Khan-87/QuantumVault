import { zeroFill } from './crypto'
let privateKey: Uint8Array | null = null
export function setSessionPrivateKey(value: Uint8Array) { clearSessionPrivateKey(); privateKey = value }
export function clearSessionPrivateKey() { if (privateKey) zeroFill(privateKey); privateKey = null }
/** Internal crypto/API service access only. UI components never receive this key. */
export function sessionPrivateKey(): Uint8Array {
  if (!privateKey) throw new Error('Vault is locked')
  return privateKey
}
