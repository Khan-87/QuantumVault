# Shared folder editing implementation

Status: not implemented. Existing shared-folder manifests are encrypted separately per recipient and tied to the owner's vault revision. The local shared-folder edit helpers do not authorize or persist changes.

## Target behavior

An account with edit permission can add files and create, rename, move and delete subfolders and files within the shared root while the owner is offline. The owner alone controls access. Existing owner data and legacy shares remain usable throughout migration. Public links are outside this scope.

## Implementation sequence

1. Define and review a versioned collaboration protocol. Use a canonical encrypted shared-folder state with a monotonic revision, independently of the owner's personal vault revision. Specify key generation, owner and recipient key envelopes, membership, overlapping shares, and migration. Bind ciphertext and envelopes to their context and version. Do not rely on the client to enforce authorization. Define how owner changes and offline editor changes reconcile rather than overwrite one another.
2. Implement backend collaboration records and transactional write APIs. Check active editor permission, expiry, revocation, the shared root, file membership, expected revision, and account ownership on every mutation. Define a server-verifiable opaque membership index without plaintext names, and atomically update it with the revision. Reject stale or out-of-scope writes; apply minimum IAM permissions. Prevent older clients from overwriting migrated state.
3. Implement browser-side encryption and state synchronization. Wrap collaboration keys to authorized accounts; encrypt file and folder metadata on the client. Load and decrypt canonical state, apply validated mutations, and use compare-and-swap with explicit conflict recovery. Make new uploads accessible to the owner and existing permitted recipients while the owner is offline. Define revocation/key rotation and new-member access to existing files, including partial-failure cleanup.
4. Implement editor operations: upload/confirm/cancel with owner quota and access checks; file rename/move/delete; and subfolder creation, rename, move and deletion. Handle object deletion and database updates safely, including retries, duplicate requests, stale grants and cleanup. Integrate with owner file listing and storage accounting. Deleting a non-empty folder must have an explicit, safe behavior.
5. Connect the shared-folder interface to those APIs. Show edit controls only when the server grants edit access. Keep the current view/download functionality working and display useful errors for permission changes and edit conflicts.
6. Test with two or more accounts, including owner offline, existing and future files, multiple recipients, concurrent edits, shared subfolders, permission changes, expiry and revocation, unrelated-file access attempts, interrupted uploads, quota, migration and old clients. Verify confidentiality and integrity with real cryptographic operations and inspect the deployed infrastructure before considering release.

## Boundaries

A recipient who has already received a file or key can retain a copy after revocation. A server-side membership index cannot by itself prove encrypted folder contents are honest; authorization and membership changes must be designed together. Do not expose a complete edit permission until all operations and security checks are implemented and tested.
