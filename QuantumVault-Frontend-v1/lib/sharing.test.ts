import { afterEach, describe, expect, it, vi } from "vitest"
import { shareFileWithUser } from "./api"
import { setSessionPrivateKey, clearSessionPrivateKey } from "./session-keys"
import { base64ToUint8, uint8ToBase64, generateIdentity, encryptFile, decryptFile, deserializeWrappedKey, deriveDeterministicUUID, zeroFill, serializeWrappedKey } from "./crypto"

afterEach(() => { clearSessionPrivateKey(); vi.restoreAllMocks() })
describe("email sharing", () => {
  it("wraps the owner's file key for the recipient and lets only the recipient decrypt", async () => {
    const owner = await generateIdentity(), recipient = await generateIdentity(), stranger = await generateIdentity()
    const ownerId = deriveDeterministicUUID("owner@example.com"), fileId = crypto.randomUUID()
    const plaintext = new TextEncoder().encode("a shared file")
    const encrypted = await encryptFile(plaintext.buffer as ArrayBuffer, "note.txt", owner.publicKey, fileId, ownerId)
    zeroFill(encrypted.dek)
    setSessionPrivateKey(owner.privateKey)
    let payload: any
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes("shares/recipient")) return new Response(JSON.stringify({publicKey: uint8ToBase64(recipient.publicKey)}), {status: 200})
      if (url.endsWith("/download")) return new Response(JSON.stringify({wrappedKey: serializeWrappedKey(encrypted.wrappedKey)}), {status: 200})
      if (url.endsWith("/shares") && init?.method === "POST") { payload = JSON.parse(String(init.body)); return new Response(JSON.stringify({success: true}), {status: 200}) }
      throw new Error(`Unexpected request: ${url}`)
    })
    await shareFileWithUser("token", fileId, " RECIPIENT@example.com ")
    expect(payload.email).toBe("recipient@example.com")
    expect(payload.permission).toBe("view")
    expect(base64ToUint8(payload.wrappedKey)).toHaveLength(1128)
    const shareKey = deserializeWrappedKey(payload.wrappedKey)
    const opened = await decryptFile(encrypted.blob, recipient.privateKey, fileId, ownerId, shareKey)
    expect(new TextDecoder().decode(opened.plaintext)).toBe("a shared file")
    zeroFill(opened.dek)
    await expect(decryptFile(encrypted.blob, stranger.privateKey, fileId, ownerId, shareKey)).rejects.toThrow()
  })
})
