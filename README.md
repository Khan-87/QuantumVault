# QuantumVault

Zero-knowledge, post-quantum encrypted cloud storage. A Next.js static frontend
encrypts files in the browser; a serverless AWS backend stores only ciphertext
and encrypted metadata.

## Layout

- `QuantumVault-Frontend-v1/` — Next.js 16 client (static export for Netlify)
- `backend/` — AWS CDK (TypeScript) stack: S3, DynamoDB, API Gateway, Lambda
- `netlify.toml` — Netlify build configuration for the frontend

## Status

Implemented:

- ML-KEM-768 identity and per-file DEK wrapping using the pinned specification library
- Argon2id + HKDF-SHA256 login/private-key split
- AES-256-GCM file and metadata encryption with padding for new uploads
- Encrypted private-key backup and new-device restore
- Client-side metadata decryption for the file list
- v2 file API: create, confirm, list, download, delete
- Ownership checks and hashed owner IDs in the Files table
- Unit tests for crypto, metadata, and CDK synthesis

Not done yet:

- End-to-end deployment against the Netlify site and AWS stack
- Chunked/streaming encryption for files over 200 MB
- Per-account and per-IP rate limiting and deployed end-to-end verification
- Independent review and a NIST validation citation for the thesis

## Quick start

Frontend:

```bash
cd QuantumVault-Frontend-v1
npm ci
cp .env.example .env.local   # set NEXT_PUBLIC_API_URL
npm run dev
```

Backend:

```bash
cd backend
npm ci
npm test
npm run cdk -- synth
```

## GitHub, Netlify, and AWS

1. Use `Khan-87/QuantumVault` as the GitHub remote. Review changes in a branch
   before merging to `main`. Verify the existing Netlify project's linked
   repository and production branch in its project configuration.
2. Deploy or update the AWS backend using the target account's short-lived
   deployment credentials. Check for an existing `QuantumVaultFresh` CloudFormation stack before
   bootstrapping or deploying. See [the backend setup](backend/README.md#deploy).
3. Use the CloudFormation `ApiUrl` output as `NEXT_PUBLIC_API_URL` in Netlify's
   production build environment. Include the API stage and trailing slash.
   Trigger a fresh Netlify build after setting the variable because the static
   frontend embeds it at build time.
4. Verify the live deployment with a test account and a disposable file.
   Register, upload, open a fresh browser session, sign in with the same
   password, and download the file. Compare the downloaded bytes to the original.

Netlify serves the frontend. AWS hosts API Gateway, Lambda, DynamoDB, and the
private S3 bucket for ciphertext. `NEXT_PUBLIC_API_URL` is a public endpoint
address. Keep AWS credentials and the JWT signing secret out of the frontend,
Netlify build variables, and Git.

The attached encryption specification is the design reference. New uploads use
16 KiB size padding and the pinned `@noble/post-quantum` 0.7.1 ML-KEM-768
implementation. Existing v2, unpadded blobs and legacy ML-KEM keys are covered
by compatibility tests. Passwords for new accounts and password changes require
12 characters including uppercase, lowercase, a number, and a symbol. Lost
passwords cannot be recovered. The organization snapshot is encrypted locally
and synced with the account; migration removes an old browser-local copy only
after the encrypted save succeeds.

The library's documentation does not claim an independent audit or constant-time
execution. Browser JavaScript itself cannot guarantee secret erasure or defend
against a compromised site delivery chain. Stored sizes remain approximate;
file counts, timing, and access patterns still leak.

**Deployment caution:** production Netlify automatically publishes `main` and
the updated frontend requires the new backend endpoints. Prepare a reviewed
AWS change set and deploy the backend first. The existing AWS stack contains an
S3 auto-delete custom resource absent from this version: check its removal and
back up data before deploying. Deploy the frontend only after backend and data
compatibility are verified. No production upgrade has been tested end to end.
