# QuantumVault — project description and developer handoff

Last reviewed: 10 December 2026. This is a working handoff, not proof of the current production state. Verify code, Git, and cloud resources before relying on deployment details; the local workspace contains important unpublished changes.

## What the project is

QuantumVault is a thesis-oriented web application for storing, organizing, previewing, and sharing files. It aims to provide a familiar drive-style experience while encrypting file contents in the browser and using post-quantum cryptography to protect file keys. The intended audience is ordinary storage users: routine screens should use straightforward storage terminology rather than showing ML-KEM or implementation details.

- Production website: https://quantumvault0.netlify.app/
- GitHub repository: https://github.com/Khan-87/QuantumVault
- AWS region: `us-east-1` (US East, N. Virginia)
- Last known production CloudFormation stack: `QuantumVaultFresh`
- Last known production API: `https://g0d5ca251b.execute-api.us-east-1.amazonaws.com/prod/`
- Last known production storage bucket: `quantumvaultfresh-quantumvaultstoraged4f3428e-opgckhpdtyya`
- Last known AWS account: `065882629402`

These identifiers are operational context, not credentials. Obtain current values from the actual AWS and Netlify configuration before changing anything. Older AWS stacks, buckets, and tables have existed in multiple regions; never delete one based solely on its name or this document.

## Important: local work and production differ

At this handoff the checked-out local branch is `codex/file-size-display` at `03e594f`, with many uncommitted changes and untracked files. The locally cached `origin/main` may be stale. Production was last observed on GitHub/Netlify commit `551d0c6` (Gmail signup verification); it was built separately on top of `e150e7a`. The local branch contains additional upload/deletion recovery work that was not part of that production backend release. Local UI, branding, articles, and other features also include unpublished changes.

**Before editing, pulling, committing, deploying, or cleaning files:**

1. Inspect `git status --short`, branch, history, and local changes. Preserve uncommitted and untracked work; do not reset or overwrite it.
2. Fetch remote refs when appropriate and compare exact commits. A fetch does not merge the local workspace; use an isolated checkout if that avoids disturbing it.
3. Check Netlify's actual published commit and AWS CloudFormation state. A successful frontend build or local test does not establish backend compatibility.
4. Review the intended release independently. Do not blindly deploy the local CDK stack or push all workspace changes: its recovery infrastructure and behavior may differ from production.
5. Keep this document current when confirmed state changes. Older README and files in `docs/` may describe earlier plans or packages and can be stale.

User preference: preserve existing features, visual appearance, encryption, data, and uncommitted work. Explain risks plainly; do not silently delete AWS resources or push/deploy a mixed collection of changes. In previous work, the user often wanted to review locally first.

## Product functionality

The web UI includes a marketing landing page, articles explaining cloud storage and post-quantum cryptography, and a workspace with dark/light themes. The local workspace also contains a separate “How it works” page and a user-supplied light/dark Lattice Lock brand mark. Verify the live site before assuming unpublished UI is deployed.

The application supports or contains code for:

- Registration, sign-in, session persistence on refresh, account/profile settings, and password change while signed in.
- Uploading files and folders, drag-and-drop, folder and subfolder organization, moving and renaming, trash/restore, and storage usage. New individual uploads are limited to 200 MiB by the client.
- Home, My Files, Recent, Shared, Starred, and Trash views; list/grid layouts, search, modified-date sorting, and file/folder details.
- Preview for supported images, PDF and text; download and context menus for files. Actual capabilities depend on browser, item type, permissions, and backend version.
- Sharing files and folders with registered users by account email. Access records, revocation, and optional expiry are implemented; check the current UI/backend permission paths when changing behavior. Folder sharing uses encrypted manifests and per-file grants, with owner-side synchronization to include later changes. Do not promise immediate synchronization when the owner is offline.

Public links for anonymous recipients are **not implemented**. Collaborative shared-folder editing and its migration were deliberately put on hold: do not present them as finished or reinstate them without a new request. Existing compatibility code for old `edit_download` permission records does not establish working shared editing. A recipient who already downloaded plaintext or obtained a key cannot be made to forget it through revocation or expiry.

## Architecture and data flow

The frontend is a Next.js 16 / React / TypeScript app. Netlify builds it as a static export (`netlify.toml`; Next config uses `output: 'export'` except for local preview). The backend is an AWS CDK TypeScript stack consisting of API Gateway, Lambda, S3, DynamoDB, IAM, and AWS-managed secrets/configuration. Netlify and AWS are separate deployments.

Typical flow:

1. The browser derives account-related keys from the password and restores the encrypted private-key backup when signing in.
2. For upload, the browser encrypts the file and metadata, requests a presigned S3 upload URL, uploads ciphertext, and confirms the record with the backend.
3. The backend authenticates requests and records metadata, ownership, access grants, and status in DynamoDB; encrypted file objects reside in a private S3 bucket.
4. A client retrieves the encrypted file and relevant key envelope and decrypts locally. Sharing wraps appropriate keys for the recipient and uses backend authorization and encrypted folder manifests.
5. Folder structure and other organization state are encrypted on the client and synced via the vault-state API. Its revisions and synchronization matter when modifying shared-folder flows.

The CDK code defines user, file, file-share, folder-share, folder-file-key and verification challenge tables. The local stack additionally defines a deletion recovery state table and scheduled recovery function. Check the deployed stack rather than assuming these local resources exist in production. S3 bucket versioning and retention policies are defined in the local CDK stack.

## Encryption and security details

`QuantumVault-Frontend-v1/lib/crypto.ts` is the authoritative implementation. New file content uses a fresh random AES-256-GCM data-encryption key (DEK); ML-KEM-768 encapsulation, HKDF-SHA256, and AES key wrap protect that DEK for a recipient. Metadata uses a separately derived AES-GCM key. Compression may be applied before 16 KiB block padding; compatibility paths exist for older formats. `@noble/post-quantum` is pinned to 0.7.1. Argon2id and HKDF derive distinct authentication and key-wrapping material from the password; the account private key has an encrypted backup. Password changes must preserve access to existing private keys/files and should be tested end to end.

File contents are intended to be encrypted before upload, but avoid unqualified “unbreakable”, certified, audited, or complete zero-knowledge claims. File sizes, counts, timing, access patterns, account information and some service-side metadata may be visible. Public-key authenticity, session storage, server authorization, and delivery of browser JavaScript affect the overall threat model. JavaScript cannot guarantee secure memory erasure. No independent audit or certification is established here.

The local session-persistence implementation (`lib/persisted-session.ts`) stores the token and base64-encoded private key in browser `sessionStorage` to survive refresh within a tab. Base64 is not encryption. It relies on browser isolation and is exposed to scripts running in that origin; evaluate this tradeoff carefully before changing it. Never add keys, passwords, tokens, verification codes, or private credentials to documentation, logs, Git, or chat. Changing crypto formats or key handling requires compatibility tests against existing data.

## Signup verification and email

The latest observed production release added email verification at signup using Gmail SMTP via Nodemailer. The backend stores an eight-digit challenge as a keyed digest in DynamoDB, enforces expiry, retry and request limits, and requires a valid code for registration. Inspect `backend/lambdas/request-verification.ts`, `verification-utils.ts`, `register.ts`, and their tests before changing the flow. Existing sign-in is separate from signup verification.

The Gmail address is provided to CDK as `VerificationSenderEmail`. The app password is expected in an AWS Systems Manager Parameter Store **SecureString** named `/quantumvault/gmail-app-password`, using the relevant region. Do not record its value. AWS Secrets Manager is also used for backend signing/enumeration secrets. Gmail app passwords can be revoked when the Google account password changes and Gmail has sending limits. The last handoff confirmed deployment, but **real email delivery and the complete signup flow had not yet been verified**; test with an inbox controlled by the user. Do not send test emails to third parties without authorization. The earlier SES setup guide and deleted ZIP references may be historical; the active implementation is Gmail SMTP.

## Source map

- `QuantumVault-Frontend-v1/app/`: app entry, layout, marketing/blog routes, and local How-it-works route.
- `QuantumVault-Frontend-v1/components/`: landing/header/footer, auth UI, dashboard, file table, upload, sharing dialogs, details, account settings, and styling.
- `QuantumVault-Frontend-v1/lib/crypto.ts`: cryptographic formats, encryption, derivation and compatibility.
- `lib/api.ts`, `auth-session.ts`, `session-keys.ts`, `persisted-session.ts`: API calls and account/session handling.
- `lib/vault-state.ts`, `folder-store.ts`, `trash-store.ts`: encrypted organization sync and local state.
- `lib/folder-share-*.ts`, `share-permissions.ts`: folder manifests, recipients, synchronization and permission compatibility.
- `backend/lib/backend-stack.ts`, `backend/bin/backend.ts`: infrastructure definition and stack entry.
- `backend/lambdas/`: authentication, file lifecycle, state, email verification, and file/folder sharing handlers.
- `backend/test/` and `QuantumVault-Frontend-v1/lib/*.test.ts`: backend and frontend tests. The backend Jest configuration prefers TypeScript source over previously emitted `.js` files.
- `docs/`: older notes and handoffs, including recovery and sharing design; some describe deferred work, not the current release.
- `artifacts/`: local build/release artifacts, not the authoritative source. Earlier deployment ZIPs were removed during this handoff and can be rebuilt if needed.

Read applicable `AGENTS.md` instructions first. In particular, the frontend's instructions require consulting the bundled Next.js documentation when making applicable framework changes.

## Run and verify locally

Use the Node/npm versions supported by the project and its dependencies. Install from lockfiles if necessary:

```bash
cd QuantumVault-Frontend-v1
npm ci
cp .env.example .env.local
# Set NEXT_PUBLIC_API_URL in .env.local, including the trailing slash.
npm run dev
```

A signup or file operation pointed at the production API changes **real AWS data**, even when the website is running on localhost. Use an isolated backend or authorized test accounts and disposable data. API Gateway/S3 CORS can differ for localhost. The existing Next configuration provides a local-only proxy mode: set `QV_LOCAL_PREVIEW=1`, `NEXT_PUBLIC_API_URL=/api-proxy/`, and `QV_PREVIEW_API_URL` to the desired API base before starting the dev server; `/storage-proxy/` is currently hard-coded to the last known production bucket. Check the destination before use. Local preview is not a separate AWS environment.

Frontend checks:

```bash
cd QuantumVault-Frontend-v1
npx vitest run
npx tsc --noEmit --incremental false
npm run build
```

Backend checks:

```bash
cd backend
npm ci
npx tsc --noEmit
npm test -- --runInBand
```

The last local cleanup run passed the frontend production build, 98 frontend tests, and 67 backend tests. Those are local automated results, not proof of live end-to-end behavior. Tests can emit expected errors or ts-jest warnings; inspect failures rather than hiding them. Avoid unnecessary tests that change live data.

## Deployment and operational cautions

- Netlify was last observed connected to GitHub `main` with automatic production publishing. `NEXT_PUBLIC_API_URL` is embedded during the frontend build and must match the intended API stage with its trailing slash.
- The user previously operated AWS through CloudShell in `us-east-1`. Check account and region before any cloud action. CloudShell home storage was about 1 GiB and filled with old `node_modules`; inspect before deleting anything. Removing local dependencies is different from deleting AWS resources.
- Before any CDK deployment, run and review a current `cdk diff` or CloudFormation change set against the real `QuantumVaultFresh` stack. Stop for unexpected bucket/table/secret/API replacement or removal and investigate. Do not put secret values in CLI arguments, Git, or logs.
- Coordinate compatible frontend and backend releases. Signup verification requires both sides; a backend-only change can break registration. Existing recovery-related local changes require separate review and deployment validation; a prior isolated AWS resource test passed selected recovery scenarios but did not prove deployed Lambda permissions, scheduling, or browser behavior. A Lambda concurrency quota increase was requested; current approval status is unknown.
- After an authorized release, verify Netlify status, the intended API and AWS stack, then test sign-in, signup email, upload, preview/download, and sharing using authorized test accounts and disposable data. Never claim these tests occurred if they did not.
- Recovery/deletion, account changes, storage buckets, and encryption migrations can affect real data. Inspect dependencies and preserve data unless the user specifically authorizes an informed destructive action.

## Future work / known limitations

1. Verify Gmail delivery and complete signup in the deployed environment, including incorrect/expired/resend cases.
2. Reconcile the local branch and production release carefully before future publishing; do not discard either side's work.
3. Review the undeployed recovery work and its AWS quota, IAM, scheduling, and browser behavior independently before enabling it.
4. Continue compatibility and security review of sharing, key authenticity, session persistence, metadata exposure, and password changes. Automated tests are not a security audit.
5. Public links and shared-folder editing are deferred unless the user explicitly changes scope.
