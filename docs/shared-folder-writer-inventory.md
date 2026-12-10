> **Historical document:** Shared-folder editing and migration have been dropped from the current scope. This document describes earlier work and does not reflect the current implementation.

# Shared-folder migration: writer and access inventory

Status: local audit of the current working tree, including unfinished changes. This is not a security certification or deployment plan. No code in this document is assumed deployed. Update this inventory when adding a writer or access path.

## Invariants for the future design

- A folder has one authoritative sharing system at a time; access and writes must check the same authority and version.
- Access must not expand because of retries, migration, old clients or mismatched state. Overlapping direct file shares remain separate grants and must be considered explicitly.
- Folder names, file names, contents and private keys remain client-side encrypted. Server-side file IDs or space membership expose structural metadata and require an explicit design decision.
- S3 operations and DynamoDB transactions are not one atomic transaction. Recovery must handle every interrupted boundary.

## Backend write paths

| Local source | Changes | Audit finding and design work |
| --- | --- | --- |
| `backend/lambdas/vault-state.ts` | Replaces the owner's entire encrypted organization snapshot and increments the vault revision. It includes more than folders: recent items, stars, profile and trash also use it. | Existing revision check prevents simple lost updates but is not a per-folder authority. Local time-based migration lease guard is incomplete and should not be the final authority. A cutover must CAS the owner snapshot and account for all clients and non-folder fields. |
| `get-upload-url.ts` | Signs an S3 PUT, reserves account quota and creates a pending file record. | Local lease check only covers the database reservation. The presigned S3 URL can remain usable independently. Design upload identity, expiration, lifecycle and recovery; verify behavior if deletion and a still-valid PUT overlap. |
| `confirm-upload.ts` | Checks S3 object size and marks a file uploaded. | The frontend assigns the file to its folder after confirmation. A successful confirmation does not prove folder mapping is persisted. Local lease check does not solve this boundary. |
| `delete-file.ts` | Reserves deletion in the local prototype, deletes S3 objects, deletes the file record and adjusts quota. | Local `pendingFileDeletes`/`deleting` approach requires retry and repair after failures; it is not a completed sweeper. Review legacy records, simultaneous retries, S3 versioned objects, stale PUT URLs, quota and eventual cleanup before reuse. No ordinary check can make S3 and DynamoDB one transaction. |
| `update-metadata.ts` | Updates encrypted file metadata; local changes allow authorized shared editors to rename. | File metadata can change while organization migration runs. A consistent cutover must specify whether metadata changes affect migration checks and ensure authority and permission checks are current. |
| `folder-sharing.ts` | Creates/replaces encrypted legacy recipient manifests and revokes folder grants. | Existing shares use recipient-specific envelopes and owner vault revision. Local lease blocks both grant and revoke; the proposed design instead requires revoke to work during migration and invalidate commit. Every legacy write needs authority/version protection. |
| `folder-file-access.ts` | Adds/removes file-key grants associated with a legacy folder recipient. | Grant records are bound to a digest of a recipient's folder envelope. Local lease guards do not implement authority or stable file-to-space membership. Migration must account for file-key grant races and overlapping direct grants. |
| `sharing.ts` | Direct file shares and revocations, recipient public-key lookup. | This is independent of folder sharing. A folder revoke should not accidentally revoke a legitimate direct file share; conversely a direct share may preserve access. A migrated folder must not silently widen access. Recipient public keys are supplied by the backend; key authenticity needs a separate threat-model decision. |
| `collaborative-folder.ts` | Candidate canonical encrypted state, membership, grants and key rotation. | Local prototype is not integrated with legacy folder authority and has a 49-member transaction limit. Stage-and-switch design, immutable staging, manifest/index integrity, old-client handling, key lifecycle and atomic cutover remain unfinished. Existing optional lease checks do not constitute a complete migration protocol. |
| `migration-lock.ts` | Candidate owner-wide lease with fencing. | Not wired into CDK or the app. Clock/expiry-based release and incomplete writer coverage mean it must not be used as the authority protocol without redesign. |
| `storage-quota.ts` | Lazily initializes account storage usage by scanning file records. | Must be reviewed alongside pending/deleting records and concurrent migration, deletion and recovery to avoid double accounting. |
| `register.ts`, `change-password.ts` | Creates an account and changes credentials/private-key backup respectively. | Not normal folder-content writes, but migration must not assume public keys/backups remain unchanged without transactional account-key checks. Password changes should not expose plaintext keys. |

## Backend reads and externally issued access

| Local source | Access | Audit finding |
| --- | --- | --- |
| `get-download-url.ts` | Returns encrypted metadata, a wrapped key and a presigned S3 GET URL. | Legacy and new authority must be checked before issuing access. Recipient path checks `fileStatus === 'uploaded'`; owner path currently does not make the equivalent check, so a `deleting` file needs explicit review. Already issued URLs remain usable until expiry. |
| `folder-sharing.ts` received route | Returns legacy recipient manifests after recipient-index query and further record/vault reads. | After cutover this path must not continue serving legacy envelopes to a recipient revoked in the new system. Index queries may be stale; do not make a safety decision solely on an eventually consistent index. |
| `sharing.ts` received route | Returns direct-share records and encrypted file metadata. | A direct share is independent authority, not automatically part of the folder's member list. Model overlap explicitly. |
| `list-files.ts` | Queries an owner's file records. | It currently returns file statuses without filtering them in the backend. Define how pending and deleting files appear, and how an interrupted deletion is repaired. |
| `collaborative-folder.ts` GET/member-list | Reads the candidate state and member data. | Current transactional member/state read lacks the future legacy/collaborative authority record. Version and grant checks must remain correct through cutover and rotation. |

## Frontend mutations and sequencing

- `lib/folder-store.ts` updates folders and file-to-folder mappings through `writeVaultValue`; `lib/trash-store.ts` does the same for trash. These are parts of a single encrypted vault snapshot.
- `components/dashboard.tsx` uploads through `uploadEncryptedFile` and then calls `assignFileToFolder`. A successful confirmation and the later mapping write are separate actions; migration must handle the gap.
- The dashboard also assigns/restores/moves files, changes stars and recent items, calls file deletion, and starts folder grant/revoke operations. A whole-vault freeze affects more than just the selected folder.
- `folder-share-sync.ts` can re-publish manifests and per-file envelopes when owner organization changes. It must not continue to publish legacy state after a collaborative cutover or accidentally recreate a revoked grant.
- `collaborative-folder-api.ts`, `collaborative-folder-state.ts`, `shared-folder-edits.ts`, and `shared-folder-merge.ts` are new local building blocks, not connected to the existing shared-folder screens. Their behavior requires validation against the final authority and migration protocol.

## Reuse and redesign decisions

- **Potentially reusable after review:** client-side encryption and key wrapping, folder-subtree validation, permission parsing, revision-based compare-and-swap, and conflict-detection tests. None alone proves authorization or safe migration.
- **Redesign:** the expiring owner-wide migration lease as the authority mechanism; simultaneous legacy and collaborative writes; per-recipient live-row promotion and the fixed-size key-rotation transaction; assumptions about upload confirmation and folder assignment.
- **Retain as a candidate, not an accepted protocol:** the new deletion reservation and tests. Evaluate the proposed roll-forward tombstone and sweeper against actual S3 versioning, stale URLs, quota and account recovery before replacing or shipping either approach.
- **Not implemented:** authoritative migration state machine, immutable staged snapshots and safe pointer flip, atomic member-set verification, robust stale-client rejection, migration orchestration, real AWS integration tests, and editor operations for all requested folder actions.

## Next implementation decision

Before changing production deletion or upload behavior further, write and review a concrete state machine and operation interleavings. It must explain the confirmed-but-unfiled upload gap, what exactly marks a deletion complete, how stalled operations are recovered, and how the migration cutover detects every relevant concurrent write. Unit mocks are useful but cannot prove DynamoDB/S3 atomicity or real IAM behavior.

## Step 2 implementation update

See `upload-deletion-recovery.md` for the current local protocol. Confirmation now supports atomic encrypted organization persistence, the dashboard persists upload destinations before transfer, pending uploads can be finished/removed, and deletion uses durable tombstones plus scheduled recovery. These changes supersede the corresponding initial audit findings; final authority/cutover and real AWS validation remain outstanding.
