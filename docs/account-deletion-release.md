# Account deletion: local implementation and release procedure

Updated 10 December 2026. Implemented locally; no deletion deployment or live account deletion has been performed.

## User experience

Profile and Settings expose Delete account. The dialog asks for the current password, requests an eight-digit Gmail verification code, verifies the code, and presents a separate final confirmation. Final confirmation explains permanent loss of file access, background cleanup, existing downloaded recipient copies, backup retention, and the ability to reuse the email after cleanup finishes. Cancel invalidates the challenge when possible; unused challenges expire after ten minutes. Sending/verifying a code alone does not start deletion.

A successful final request locks the account, advances the session version, consumes the verified challenge and creates a durable job in one transaction. Repeating the same final request after a lost response acknowledges the existing job. The frontend clears its persisted session and private key after acceptance; Return to home exits without flushing changes to the now-locked account. The UI says deletion is queued, not that physical cleanup is already complete.

## Data lifecycle and intentional limits

The worker starts no earlier than 30 minutes after acceptance to allow existing requests and signed uploads to drain. It scans authoritative DynamoDB tables with consistent reads and checkpoints every page. Owned files, owned/incoming file shares, owned/incoming folder shares, and folder-file key envelopes are cleaned. Received files owned by another user are preserved. S3 cleanup removes object versions and delete markers, including orphaned objects under the account prefix. Legacy object keys outside that prefix receive durable individual monitoring records before their file metadata is removed. Partial S3 failures preserve retriable state.

After the initial file/share/version sweep, the worker transactionally **deletes the Users record**, including its credentials, encryption backups, public key, recovery backup, profile and encrypted vault state. It does not leave a disabled email reservation. **The same email can sign up again once this transaction completes.** Signing up during pending cleanup remains blocked; deletion acceptance is not cleanup completion. Each new signup uses a random `accountId` and starts with zero storage usage, a fresh vault and browser-generated encryption/recovery keys.

The account ID is included in signed sessions and atomic write guards. Storage namespaces and folder share IDs include the account generation. Legacy accounts retain their existing namespace and keys until deletion; no file migration is required. Old sessions (including version-zero tokens) cannot authenticate against a replacement account. Recipient writes pin both the public key and account generation, and shared-owner reads resolve the current owner generation. Old file-deletion recovery cannot debit a replacement account's quota.

After release, the main cleanup job contains only its opaque ID, old storage namespace and timing state, without email, credentials or profile. Legacy object jobs similarly retain only the old object reference and timing state. A final version sweep is scheduled at least 24 hours after the deletion request to catch late uploads. Successful final sweeps delete these temporary jobs; failures retain them for retry. These follow-up jobs never scan email-based metadata or read/update the replacement account. Existing PUT URLs expire after 15 minutes; the worker's initial wait is 30 minutes. The follow-up window is finite, not an unlimited guarantee about arbitrarily stalled requests; a new account's different namespace prevents cross-account damage regardless.

Current data cleanup is distinct from historical AWS backups/PITR and shared operational log retention. Deletion does not erase recipient downloads or instantly revoke existing signed GET URLs. No immediate physical-erasure guarantee is made.

## Backend components

- `request-verification.ts`: purpose `delete-account`, current password check, session-bound deletion HMAC, password-hash fingerprint and existing email/IP limits.
- `verify-account-deletion.ts`: marks an unexpired, attempt-limited challenge as verified for this session; accepts cancel; no deletion here.
- `start-account-deletion.ts`: requires explicit final confirmation, consumes a verified/session/password-bound challenge, locks the account and persists the job atomically. Idempotent acknowledgement for the same final request.
- `account-write-guard.ts`: protected mutations use a transaction with an active account/session/generation condition. Existing account updates merge the guard instead of adding a duplicate DynamoDB item. Recipient conditions prevent new grants to a deleting account. Single-write conflict semantics are retained.
- `auth-utils.ts`, `login.ts`, `recover-password.ts`: deletion locks block new sessions, old sessions and recovery; signup/login sessions carry the random account identity for new accounts.
- `cleanup-account.ts`: scheduled worker with a durable scheduler lease, page checkpoints and replay on failures. Lease duration is 360 seconds; Lambda timeout is 300 seconds. Early exit retains the scheduler page for replay. Errors log opaque job IDs and error type, not credentials or verification codes.
- `account-deletion-cleanup.ts`: drains versions for an exact object key without deleting adjacent keys. This assumes a general-purpose S3 bucket's lexical key listing, as used by this CDK stack.

New AWS infrastructure: retained AccountDeletionJobs table, VerifyAccountDeletionHandler, StartAccountDeletionHandler, CleanupAccountHandler, two POST auth routes and a one-minute EventBridge schedule. No new package dependencies are required. The worker needs DynamoDB access to the relevant tables plus `s3:ListBucketVersions` and `s3:DeleteObjectVersion`. Protected writes require Users-table ConditionCheckItem permission. Alarm/operational monitoring and volume-dependent scan costs must be considered before production rollout; the initial implementation favors authoritative scans over eventually consistent indexes.

## Releasing safely

The local CDK stack still includes unrelated previously undeployed file-deletion recovery infrastructure. **Do not deploy the local stack wholesale.** A separate candidate backend release is prepared from the user-supplied deployed source plus the known recovery update, preserving RegisterHandler's 600-second timeout. Its source is packaged separately; inspect a fresh AWS diff against the real stack before use. CloudShell `~/qv-recovery-deploy/backend` is the latest known successfully deployed baseline.

Deploy the backend and all guarded mutation handlers together, before the frontend. During a rolling deployment keep the new deletion UI unpublished. Inspect the diff: expected additions are the deletion table, three handlers, schedule, API resources/deployment and IAM/code changes; existing user/file tables and the storage bucket should not be replaced or deleted. Preserve sender/SSM parameters and recovery functionality. Review actual account quotas and worker permissions.

Before enabling this destructive feature publicly, test in an isolated AWS environment with disposable accounts and ciphertext: password/code/confirmation, cancel, expiry/replay, lost final responses, session invalidation, new uploads/shares blocked after locking, multiple pages, old S3 versions/delete markers, late signed PUTs, partial storage failures and worker restart. Verify another account's files survive, and verify signup is blocked while cleanup is pending, then the same email can register with a different identity and empty storage; verify old sessions, stale shares, late cleanup and old quota recovery cannot affect that replacement account. Mocked local tests and a synthesized stack do not validate deployed IAM, actual DynamoDB conditions, Gmail delivery, scheduler behavior or browser interaction against AWS.

## Local validation

Full local backend: 20 suites / 122 tests passed. Production-compatible release backend: 17 suites / 93 tests passed. Frontend: 19 suites / 108 tests passed. Backend/frontend TypeScript checks and the frontend production build passed. A final account-generation condition on deletion acceptance was verified again with its focused suite. The automated checks cover verification, idempotent final submission, transaction guards, incoming/outgoing share cleanup, ownership isolation, version pagination/partial failures, temporary legacy-object jobs, scheduler lease behavior, email reuse, account-generation/session isolation, stale share reads and old quota recovery using mocked AWS services. Actual AWS integration and manual browser interaction remain pending. Local passing tests do not establish deployed behavior.
