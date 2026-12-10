> **Historical document:** Shared-folder editing and migration have been dropped from the current scope. This document describes earlier work and does not reflect the current implementation.

# QuantumVault shared-folder migration: review handoff

## Request for the reviewer

Please review the proposed migration protection and suggest a complete, secure design and implementation sequence. In particular, identify race conditions, data-loss risks, recovery problems, and assumptions that the current tests do not establish. The current implementation is **work in progress**, not a deployment-ready solution. Please inspect the code rather than assume the proposed safeguards are correct.

## Project and goal

QuantumVault is a web-based file storage application. The browser encrypts file data and metadata before upload. The design uses ML-KEM key envelopes to distribute file keys, and AES-GCM for encrypted data and metadata. The AWS backend stores ciphertext and encrypted metadata; it must not receive plaintext file contents, filenames, or private keys. The project is deployed in AWS `us-east-1`; a Netlify site serves the frontend. The user asked us not to push the current changes to GitHub yet.

The long-term goal is to share files and folders by account email with three permissions: View, View & Download, and Edit & Download. An authorized folder editor should eventually be able to upload, move, rename and delete files and manage subfolders, including when the owner is offline. Only the owner should manage access, including revocation and expiry. Like any system that lets someone view decrypted content, a view-only option cannot prevent that person from saving a copy.

The user is currently asking us to focus on **protecting migration** of existing shared folders to a new collaborative folder state. Public links are postponed.

## Existing architecture and why migration is needed

- The owner's folder organization and file-to-folder mappings live in a single owner-private encrypted vault snapshot, stored in the users table with `vaultRevision` (`QuantumVault-Frontend-v1/lib/vault-state.ts` and `backend/lambdas/vault-state.ts`).
- Legacy folder sharing produces a separate encrypted manifest and wrapped manifest key per recipient. File keys are separately wrapped for recipients (`folder-share-api.ts`, `folder-share-sync.ts`, `folder-sharing.ts`, `folder-file-access.ts`). Recipients receive snapshots tied to the owner's vault revision.
- An editor who is not the owner cannot update the owner's encrypted organization snapshot or independently update all recipients' separate manifests while the owner is offline.
- A candidate replacement is a canonical encrypted shared-folder state with one collaboration key, a separate wrapped key per member, a state revision, member permissions and membership revision. The backend still needs independently enforceable authorization and scoped file membership; it cannot safely trust an encrypted manifest's client-provided membership claims.

The legacy and new systems are **not yet integrated**. Existing shares have not been migrated or switched over. The new collaborative state is not connected to the existing shared-folder screens. File upload/move/delete by recipients and full subfolder editing are not finished.

## Specific migration race

A migration must copy a consistent folder structure, file references and access settings, then safely switch readers and writers from the old system to the new one. The following are examples of races:

1. **Deletion:** The old delete handler removed an S3 object before deleting its DynamoDB file record. A migration starting between those actions could copy a reference to an object that was already deleted.
2. **Upload:** An upload could start before migration, then finish while the snapshot was being copied. The migration could omit it, or the user's file-to-folder mapping could arrive later.
3. **Folder and sharing changes:** A rename, move, grant, revoke, expiry change, or file-key update could make the migration snapshot or copied permissions stale. A delayed grant must not silently restore access after revocation.
4. **Interrupted migration:** A client may close, lose connectivity, or let its lock expire after partially copying the state or members. It must not cause data loss, unintentionally grant access, or permanently block the account.
5. **Old clients and two authorities:** If the legacy and new systems both accept writes or revocations, changing access in only one system can leave unintended access in the other. The cutover must be explicit, safe, and compatible with or reject older clients.

## Work attempted so far

All of the following is local, uncommitted work. It has not been pushed or deployed.

### New shared state

- `QuantumVault-Frontend-v1/lib/collaborative-folder-crypto.ts`: candidate versioned AES-GCM encrypted canonical manifest bound to owner ID, root folder ID and revision; existing ML-KEM wrappers distribute its key.
- `collaborative-folder-state.ts`, `shared-folder-edits.ts`, and `shared-folder-merge.ts`: client-side state reads/edits, compare-and-swap transport interface, subtree validation and conservative three-way merge. The merge requires a trusted common base, which the app does not yet persist or integrate.
- `backend/lambdas/collaborative-folder.ts`: candidate backend state and member storage, revision checks, owner-only membership management, and atomic key rotation with optional member revocation. Membership changes use a membership revision. Key rotation currently supports at most 49 total remaining members in one DynamoDB transaction.
- `backend/lib/backend-stack.ts`: local infrastructure changes propose a separate collaboration table and API. This is not deployed and is not the same as a complete migration.
- `collaborative-folder-migration.ts`: a **planning/validation function only**. It compares old and candidate new manifests and member settings and fails closed on differences. It does not execute or coordinate migration.

### Migration lease and guards

- `backend/lambdas/migration-lock.ts`: an **unwired** candidate owner-wide five-minute lease, tied to the expected owner vault revision, with a random token and monotonically incremented fencing number. It can be renewed or released. It is not currently connected to an API endpoint or the frontend.
- `backend/lambdas/vault-state.ts`: local changes add a conditional write that rejects changes during an active lease, returning a temporary error rather than declaring a permanent revision conflict.
- `backend/lambdas/folder-sharing.ts` and `folder-file-access.ts`: local transactions condition legacy folder share changes and folder-file key changes on the lease being inactive.
- `backend/lambdas/collaborative-folder.ts`: optional migration fields on candidate create/grant operations check the lease token, fence, expiration, folder and vault revision; recipient migration additionally checks the old wrapped key and the expected old permission/expiry in the same transaction. No migration orchestrator currently sends these fields.
- `backend/lambdas/get-upload-url.ts` and `confirm-upload.ts`: local changes condition starting and confirming uploads on no active migration lease.
- `backend/lambdas/delete-file.ts`: local changes try to reserve deletion transactionally before touching S3 by incrementing `pendingFileDeletes` and marking the file `deleting`. The migration lease acquisition checks that there are no pending deletions. The final transaction deletes the record and adjusts storage usage and the counter; a file already marked `deleting` can be retried without incrementing the counter again. This changes critical production deletion behavior and needs careful independent review before deployment.

### Tests run

- Local unit tests cover portions of encryption, key wrapping, conflict detection, migration planning, lease conditions and mocked upload/deletion flows.
- The most recent targeted backend run for upload/deletion and migration lease passed 17 tests; a targeted frontend TypeScript check passed. Earlier targeted folder-sharing and collaborative-state tests passed as well.
- These tests use mocks or simulated services. They do **not** prove DynamoDB/S3 atomicity, IAM permissions, real concurrent execution, production data compatibility, full migration behavior, or two-account end-to-end operation. No test establishes that a real migration is currently safe.
- Backend Jest may resolve generated `.js` files before `.ts` files. Run `npm run build` in `backend` before the backend tests, or verify and fix test module resolution, so tests exercise current source.

## Where progress has stalled / unresolved issues

1. **There is no complete migration protocol or cutover.** The lease is not wired up, no orchestrator acquires/renews it and calls the guarded writes, and no UI uses the canonical state. The migration plan does not migrate data.
2. **It is not proven that every relevant writer is guarded.** Audit all file operations, pending uploads, deletion retries, metadata updates, direct shares, legacy sync, recipient edits, old clients and out-of-band behavior. Check whether completed uploads can be omitted from the folder snapshot because the frontend has not yet persisted its file-to-folder mapping.
3. **Lease/fencing correctness needs review.** Each handler computes `:now` in application code before DynamoDB executes a transaction; consider delayed requests, clock skew, lease expiration, renewal, and whether a stale operation can commit after expiration or after another operation starts. A fencing number only helps where every relevant operation checks it atomically. Do not rely on an initial read alone.
4. **Deletion recovery is incomplete.** If the S3 operation or final database transaction fails after a deletion reservation, `pendingFileDeletes` can remain positive and block migration. The delete handler can retry a known `deleting` record, but there is no verified user-facing or automated repair workflow for abandoned reservations, and concurrent retries and quota correctness need stronger testing. Never clear a reservation blindly while an S3 operation may still be in flight.
5. **Cross-system authorization is unresolved.** A migrated grant and a legacy grant can diverge, particularly when an old client revokes or recreates access. A cutover must prevent legacy updates or synchronize both systems without a window of unintended access. Existing client compatibility and safe rollback must be designed explicitly.
6. **Key rotation and membership limits need review.** Rotation uses a fresh key and an atomic transaction for state and member envelopes, but is not connected to the app. It has a transaction-size member limit. Revocation cannot retract data or keys a recipient already saved; assess key rotation after expiration, regrant, partial failures and overlapping shared folders.
7. **File authorization and recipient edits are separate unfinished work.** The server must know that a file belongs to a shared subtree before allowing scoped editing, without learning plaintext names or trusting arbitrary client membership assertions. Folder-level encryption alone does not provide this authorization. Uploads by editors must preserve owner quota and give appropriate access to all permitted users while the owner is offline.
8. **Potential deployment and data compatibility risks remain.** Review CDK changes, existing retained tables and data, compatibility with existing deployed clients, and S3 versioning/cleanup. Do not reset accounts or delete data as a shortcut. Do not deploy or push these local changes without completing the design, testing, and the user's chosen release process.

## Requested response from the reviewing AI

Please propose:

1. A concrete threat model and invariants for the migration and cutover.
2. An atomic, resumable state machine for legacy-to-collaborative migration, including fencing, expiration, old clients and concurrent operations.
3. A safe S3/DynamoDB deletion and retry/recovery protocol, and handling for uploads already in flight.
4. How recipient permissions, expiration, revocation and wrapped keys remain consistent before, during and after cutover.
5. A verification plan with meaningful concurrent tests, simulated failures, real AWS integration tests, and rollback criteria.
6. Any simpler alternative that preserves the project's client-side encryption and owner's offline requirement, with explicit tradeoffs.

Do not include credentials or secrets in any shared report. The user has provided test credentials in chat previously; they are intentionally omitted here.
