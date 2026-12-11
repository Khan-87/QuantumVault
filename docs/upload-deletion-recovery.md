# Step 2: local upload and deletion recovery

Implemented locally; not deployed. Automated tests use mocked AWS clients, plus CDK synthesis and frontend tests. Shared-folder editing is out of scope.

## Upload protocol

1. The dashboard persists the intended folder in the encrypted vault snapshot before requesting an upload record. No plaintext folder name is sent to AWS.
2. Creating a pending record reserves quota and increments `pendingFileUploads` in the same transaction. The record carries `uploadReservation` so later retries cannot decrement a counter twice.
3. After S3 transfer, confirmation checks the object size and records its S3 version; new uploads are rejected if versioning is unavailable. The current dashboard submits an encrypted organization snapshot with its expected revision. One transaction saves that snapshot, confirms the file, and releases the pending-upload reservation.
4. A conflicting snapshot leaves the file pending. An ambiguous confirmation freezes further browser organization writes until reload. An identical confirmation payload can be replayed using its stored digest and resulting revision.
5. Pending files remain visible under “Uploads to finish”. After reload, the user can finish confirmation with the saved destination or explicitly remove the incomplete upload. Missing S3 content is never treated as successfully uploaded. A failed transfer must be uploaded again; byte-range transfer resumption is not implemented.
6. Downloads of newly confirmed files select the recorded object version, so another PUT through the old URL does not silently replace the confirmed content.

Legacy confirmation without a snapshot remains compatible. Legacy pending records do not have reservation counters. Existing pending records without reservation counters require compatibility checks before deployment.

## Deletion protocol

1. A transaction changes the file to `deleting`, records the recovery account, and increments `pendingFileDeletes`. For a pending upload it also releases the pending-upload reservation. Concurrent confirmation changes the reservation flag and causes a stale delete transaction to fail.
2. Cleanup checks and deletes the current S3 objects. Only absence (404) is accepted as already cleaned; permission/network errors keep the reservation.
3. A transaction changes the record to `deleted`, removes the encrypted metadata/key envelope, releases quota once, and decrements `pendingFileDeletes` once. The retained row prevents reuse of the same file ID.
4. List/download handlers exclude deleted files. A scheduled worker rediscovers deleting/deleted records, rereads each consistently, retries interrupted deletion, and removes objects recreated by late signed PUT requests. Already deleted rows never decrement quota again. HEAD avoids adding delete markers on every sweep when no current object exists.

The bucket is versioned: prior object versions are retained according to the existing bucket policy. This is logical deletion, not a promise of physical erasure. Previously issued GET URLs can remain usable until expiry. The recovery worker is configured in local CDK to run every 15 minutes; it is not running on AWS yet.

## Remaining release checks and limits

- Exercise real DynamoDB transaction conditions, S3 versioned operations, concurrent retries, expired/in-flight PUT requests, IAM grants, and browser recovery in an isolated AWS environment.
- The worker saves scan progress after each bounded page and resumes on later runs. Failed rows are retried on the next complete pass. Tombstones are retained and scanned indefinitely, so this design may become costly at scale; monitor worker errors and pass duration.
- Old experimental `deleting` records without `deletionOwnerEmail` require repair before deployment; the worker reports them and does not guess an account.
- If a folder is moved/deleted by another device during an interrupted upload, recovery uses the current encrypted organization snapshot; it must never overwrite that snapshot with stale saved state.

A separate opt-in real AWS test script is available at `backend/scripts/check-recovery-aws.cjs`. It creates uniquely named temporary test resources in us-east-1 and attempts to remove only resources it created. It does not deploy or validate Lambda permissions, the schedule, or browser behavior. It has not been run against AWS.
