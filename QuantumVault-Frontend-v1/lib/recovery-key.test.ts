import { describe, expect, it } from "vitest"
import { createRecoveryBackup, generateRecoveryKey, openRecoveryBackup, deriveRecoveryVerifier } from "./recovery-key"

describe("recovery backup", () => {
  it("restores the original key only with the recovery key and account", async () => {
    const original = crypto.getRandomValues(new Uint8Array(2400))
    const key = generateRecoveryKey()
    const backup = await createRecoveryBackup(original, key, "person@example.com")
    expect(await openRecoveryBackup(backup, key, "PERSON@example.com")).toEqual(original)
    await expect(openRecoveryBackup(backup, generateRecoveryKey(), "person@example.com")).rejects.toThrow()
    await expect(openRecoveryBackup(backup, key, "other@example.com")).rejects.toThrow()
    const bytes = Uint8Array.from(atob(backup.ciphertext), c => c.charCodeAt(0))
    bytes[0] ^= 1
    await expect(openRecoveryBackup({ ...backup, ciphertext: btoa(String.fromCharCode(...bytes)) }, key, "person@example.com")).rejects.toThrow()
  })
  it("derives a stable verifier bound to the account and independent of the key", async () => {
    const key = generateRecoveryKey()
    const verifier = await deriveRecoveryVerifier(key, "person@example.com")
    expect(verifier).toMatch(/^[a-f0-9]{64}$/)
    expect(verifier).not.toBe(key.slice(4))
    expect(await deriveRecoveryVerifier(key, "PERSON@example.com")).toBe(verifier)
    expect(await deriveRecoveryVerifier(key, "other@example.com")).not.toBe(verifier)
  })
  it("rejects malformed keys and produces distinct random keys", async () => {
    expect(generateRecoveryKey()).not.toBe(generateRecoveryKey())
    await expect(createRecoveryBackup(new Uint8Array(32), "invalid", "person@example.com")).rejects.toThrow("Invalid recovery key")
  })
})
