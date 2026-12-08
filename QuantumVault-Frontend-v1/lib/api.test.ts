import { describe, it, expect, vi } from "vitest"
import {
  deriveDeterministicUUID,
  encryptFile,
  encryptMetadata,
  generateIdentity,
  serializeWrappedKey,
  zeroFill,
} from "@/lib/crypto"
import { resolveFileRecords, uploadEncryptedFile, type FileRecord } from "@/lib/api"

async function encryptedRecord(fileName: string) {
  const ownerId = deriveDeterministicUUID("owner@example.com")
  const fileId = crypto.randomUUID()
  const { publicKey, privateKey } = await generateIdentity()
  const encoded = new TextEncoder().encode("hello from the vault")
  const plaintext = encoded.buffer.slice(
    encoded.byteOffset,
    encoded.byteOffset + encoded.byteLength
  ) as ArrayBuffer

  const { blob, wrappedKey, dek, compressed, originalSize } = await encryptFile(
    plaintext,
    fileName,
    publicKey,
    fileId,
    ownerId
  )

  const encryptedMetadata = await encryptMetadata(
    {
      fileName,
      mimeType: "text/plain",
      originalSize,
      compressed,
    },
    dek,
    fileId,
    ownerId
  )
  zeroFill(dek)

  const record: FileRecord = {
    fileId,
    fileSize: blob.length,
    encryptedMetadata,
    wrappedKey: serializeWrappedKey(wrappedKey),
    fileStatus: "uploaded",
    uploadTimestamp: new Date().toISOString(),
  }

  return { record, privateKey, ownerId }
}

describe("resolveFileRecords", () => {
  it("decrypts a filename from the wrapped DEK and encrypted metadata", async () => {
    const { record, privateKey, ownerId } = await encryptedRecord("thesis-notes.pdf")
    const [resolved] = await resolveFileRecords([record], privateKey, ownerId)

    expect(resolved.fileName).toBe("thesis-notes.pdf")
    expect(resolved.originalSize).toBe(new TextEncoder().encode("hello from the vault").length)
    expect(resolved.fileSize).toBeGreaterThan(resolved.originalSize!)
    expect(resolved.encryptedMetadata).toBe(record.encryptedMetadata)
  })

  it("falls back to a neutral name when metadata cannot be decrypted", async () => {
    const { record, privateKey, ownerId } = await encryptedRecord("private-name.txt")
    const tampered: FileRecord = {
      ...record,
      encryptedMetadata: record.encryptedMetadata!.replace(/.$/, (c) =>
        c === "A" ? "B" : "A"
      ),
    }

    const [resolved] = await resolveFileRecords([tampered], privateKey, ownerId)
    expect(resolved.fileName).toBe("File unavailable")
  })
})

describe("upload cancellation", () => {
  it("does not create a server record if cancellation occurs before encryption", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
    const controller = new AbortController()
    controller.abort()
    const file = new File(["hello"], "sample.txt", { type: "text/plain" })
    await expect(uploadEncryptedFile("token", file, new Uint8Array(), "owner", undefined, undefined, controller.signal)).rejects.toMatchObject({ name: "AbortError" })
    expect(fetchMock).not.toHaveBeenCalled()
    fetchMock.mockRestore()
  })
})
