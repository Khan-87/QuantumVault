# QuantumVault Frontend

Next.js (static export) client for **QuantumVault**, a zero-knowledge,
post-quantum encrypted file vault. All encryption and decryption happens in the
browser; the server stores only opaque ciphertext and encrypted metadata.

## Run locally

```bash
npm install
cp .env.example .env.local   # set NEXT_PUBLIC_API_URL to the deployed API stage
npm run dev                  # http://localhost:3000
```

The API URL must include the API Gateway stage and a trailing slash, for
example:

```text
NEXT_PUBLIC_API_URL=https://abc123.execute-api.us-east-1.amazonaws.com/prod/
```

## Checks

```bash
npx tsc --noEmit     # type-check
npx vitest run       # crypto + metadata unit tests
npm run build        # production static export into out/
```

## End-to-end smoke test

The full flow was exercised in a real browser against a local mock of the API
(register → upload → list with locally decrypted filename → download → sign out
→ sign in with key restore → wrong-password rejection → delete to trash →
permanent delete). The downloaded file's SHA-256 matched the original. Repeat
it against a deployed stage before trusting a build.

## Crypto design (v2)

- **Identity:** one ML-KEM-768 keypair per user.
- **Password:** Argon2id (64 MiB, 3 passes, 1 lane, 32-byte output) over a
  random 16-byte salt. Implemented with `hash-wasm` because the pure-JS
  `@noble/hashes` build took ~3.4 s per derivation in the browser; the WASM
  build takes ~0.3 s and produces identical output.
- **Split:** HKDF-SHA256 derives an independent login token (`QV-v2-auth`) and
  private-key wrapping key (`QV-v2-wrap`).
- **Backup:** the ML-KEM private key is encrypted with AES-256-GCM under the
  wrapping key.
- **Files:** every file gets a fresh random 32-byte AES-256-GCM DEK. The DEK is
  wrapped with ML-KEM-768 (`encapsulate` → HKDF → AES-KW).
- **Metadata:** filename, MIME type, and sizes are encrypted with a key derived
  from the file DEK. The server never receives a plaintext filename.
- **Blob:** `version(1) ‖ flags(1) ‖ kemCT(1088) ‖ wrappedDEK(40) ‖ iv(12) ‖ ciphertext+tag`.
- **Login check:** after restoring the private-key backup, the client
  encapsulates to the stored public key and decapsulates with the restored
  private key to prove the pair matches.

## Security notes / current limits

- The web host must deliver trusted JavaScript. Compromised code can steal secrets.
- New encrypted file sizes are padded to 16 KiB; older uploads remain unpadded.
  File counts, approximate sizes, timing, and access patterns remain visible.
- Files are encrypted in memory with a **200 MB** limit; streaming is not yet implemented.
- Existing email-derived owner IDs are part of file authentication data. Changing
  an account email requires a separate migration.
- New passwords require 12 characters with uppercase, lowercase, a number and a
  symbol. Lost passwords cannot be recovered.
- ML-KEM uses `@noble/post-quantum` 0.7.1. The library does not claim independent
  audit or constant-time execution. Existing v2 file compatibility is tested.
- Browser memory cleanup is best effort; JavaScript cannot guarantee erasure.
- The frontend requires matching backend endpoints for encrypted organization,
  password changes, and file renames. Deploy the backend before this frontend.
