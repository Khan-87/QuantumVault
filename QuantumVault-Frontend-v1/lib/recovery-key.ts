"use client"

import { base64ToUint8, uint8ToBase64, zeroFill } from "./crypto"

// A recovery key is independent of the password and must never be sent to the server.
// This format is deliberately versioned so future changes can coexist with old keys.
const PREFIX = "QV1"
const encoder = new TextEncoder()

export function generateRecoveryKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  try { return `${PREFIX}-${Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("")}` }
  finally { zeroFill(bytes) }
}

function decodeRecoveryKey(value: string): Uint8Array {
  const match = /^QV1-([0-9a-f]{64})$/i.exec(value.trim())
  if (!match) throw new Error("Invalid recovery key")
  return Uint8Array.from(match[1].match(/../g)!, pair => parseInt(pair, 16))
}

async function recoveryWrappingKey(recoveryKey: string, email: string): Promise<CryptoKey> {
  const bytes = decodeRecoveryKey(recoveryKey)
  try {
    const material = await crypto.subtle.importKey("raw", bytes, "HKDF", false, ["deriveKey"])
    return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: encoder.encode(email.trim().toLowerCase()), info: encoder.encode("QuantumVault recovery key v1") }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"])
  } finally { zeroFill(bytes) }
}

export type RecoveryBackup = { version: 1; ciphertext: string; nonce: string }

export async function createRecoveryBackup(privateKey: Uint8Array, recoveryKey: string, email: string): Promise<RecoveryBackup> {
  const key = await recoveryWrappingKey(recoveryKey, email)
  const nonce = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, additionalData: encoder.encode("QuantumVault recovery backup v1") }, key, privateKey)
  return { version: 1, ciphertext: uint8ToBase64(new Uint8Array(ciphertext)), nonce: uint8ToBase64(nonce) }
}

export async function openRecoveryBackup(backup: RecoveryBackup, recoveryKey: string, email: string): Promise<Uint8Array> {
  if (backup.version !== 1) throw new Error("Unsupported recovery backup")
  const nonce = base64ToUint8(backup.nonce)
  if (nonce.length !== 12) throw new Error("Invalid recovery backup")
  const key = await recoveryWrappingKey(recoveryKey, email)
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce, additionalData: encoder.encode("QuantumVault recovery backup v1") }, key, base64ToUint8(backup.ciphertext)))
}

/** A separate, domain-separated verifier is used for recovery authorization.
 * It does not expose the recovery key or the AES key used for the backup. */
export async function deriveRecoveryVerifier(recoveryKey: string, email: string): Promise<string> {
  const bytes = decodeRecoveryKey(recoveryKey)
  try {
    const material = await crypto.subtle.importKey("raw", bytes, "HKDF", false, ["deriveBits"])
    const derived = new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: encoder.encode(email.trim().toLowerCase()), info: encoder.encode("QuantumVault recovery verifier v1") }, material, 256))
    try { return Array.from(derived, b => b.toString(16).padStart(2, "0")).join("") }
    finally { zeroFill(derived) }
  } finally { zeroFill(bytes) }
}
