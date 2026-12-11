Latest email-reuse update (10 December 2026): the current local implementation deletes the user record and permits re-registration after cleanup. The historical notes below are superseded by `account-deletion-release.md` and the top of PROJECT-DESCRIPTION.md. Temporary storage jobs are anonymized and removed after their final sweep. Nothing in this update has been deployed.

# QuantumVault account deletion — handoff

## Latest local implementation update

The original work-in-progress description below is historical. The local implementation now includes the profile dialog, transactional write guards, atomic final acceptance, login/recovery locking, a durable scheduled cleanup worker, S3 version cleanup, and retry monitoring. See `account-deletion-release.md` for current behavior, limitations and release requirements. It has not been deployed or verified end to end against AWS. The email remains permanently reserved; minimal deletion records persist for late-upload monitoring.

## Earlier handoff

Updated: 10 December 2026. Project: `/home/krazy/Documents/QuantumVault`. The user wants this feature implemented, but no account deletion is currently available or deployed. Preserve all existing uncommitted changes; the workspace is already dirty and some important files are untracked.

## What the user approved

Add Delete account in profile settings. The intended order is:

1. User clicks Delete account and sees an explanation of consequences.
2. User supplies their current password.
3. An eight-digit verification code is emailed to the account address and entered by the user.
4. After verification, show a final “Are you sure?” confirmation with a separate Delete account action.
5. Only that final action initiates deletion; communicate progress and the consequences accurately.

The approved email subject is `QuantumVault account deletion verification code`. The message includes the code, its 10-minute expiry, and guidance to ignore the message and secure the account if not requested. No email should be sent until the user actually invokes the workflow.

## Work done locally

- `backend/lambdas/request-verification.ts`: accepts purpose `delete-account`. Requires a valid authenticated session and verifies the current password's derived authentication hash against the account. Sends the code to the authenticated account email (ignoring a supplied alternate address), using the existing Gmail SMTP path. Applies existing IP limit, resend delay and 10-minute challenge expiry. Issuing a new deletion code removes an old `verifiedAt` marker.
- `backend/lambdas/verification-utils.ts`: adds a deletion-specific challenge key and HMAC digest bound to the account, verification code and signed-in token. It is separate from signup, password-change and recovery codes.
- `backend/lambdas/verify-account-deletion.ts`: source for a code-verification handler. It checks the signed-in session and code, increments attempts conditionally, verifies the session-bound HMAC and conditionally records `verifiedAt`. It does not delete anything. This handler is **not wired to an API route or CDK stack**. Review its assumptions again when designing final challenge consumption, especially replay, expiry, concurrent resend and final confirmation.
- Tests: `backend/test/account-deletion-verification.test.ts` and `backend/test/verify-account-deletion.test.ts` cover requesting a code with the correct/incorrect password, authenticated recipient, code domain separation, successful verification, invalid code/session and conditional failures. Four focused tests passed together on a staged copy; backend TypeScript `--noEmit` passed. Tests mock AWS and do not establish end-to-end behavior or actual AWS IAM.
- `docs/account-deletion-notes.md` describes data-model and deletion hazards.

There is no UI implementation, final deletion endpoint, deletion job, worker, durable cleanup, or production deployment for account deletion. Do not claim deletion or verification is ready for user testing. No account data was deleted. The request-verification and verify handler changes are local and uncommitted.

## Current deployed recovery context

The user deployed a production-compatible recovery backend to CloudFormation stack `QuantumVaultFresh` in `us-east-1`, AWS account `065882629402`, through CloudShell. A later deployment increased `RegisterHandler` timeout to 600 seconds following CloudWatch-confirmed 3-second registration timeouts. The API Gateway timeout remains a separate constraint; the browser can still time out first. The user was asked to retry signup with a fresh code but this chat does not confirm the result. The recovery frontend changes were local, and live publication/end-to-end recovery were not confirmed. Existing accounts without a recovery key cannot recover old encrypted files through that method; the user chose not to expose recovery-key setup in Settings for existing accounts. See `docs/password-recovery-release.md`, but note it predates that decision and the backend deployment.

CloudShell's `~/qv-recovery-deploy/backend` is the latest known production-compatible CDK source, including the recovery deployment and the 600-second registration timeout. The local project `backend/lib/backend-stack.ts` contains unrelated previously undeployed file-deletion recovery infrastructure and **must not be deployed wholesale**. Before creating a new deployment, obtain/reconcile the exact deployed CloudShell source and compare `cdk diff`; avoid reverting recovery or changing unrelated resources. A previously staged production-compatible backend exists at `/tmp/qv-account-delete-work/backend`, but it predates the 600-second timeout and is ephemeral. Existing CloudShell directories may have limited space. Do not publish, push, or deploy unless authorized for that action in the current context.

## Main engineering work still needed

1. Design a durable deletion lifecycle and implement final confirmation to atomically consume the verified, unexpired challenge, lock the account, and invalidate sessions. Keep email ownership reserved while deletion runs; handle login and in-flight authenticated operations. Require server-side enforcement of final confirmation.
2. Build an idempotent, retryable cleanup worker with durable state and explicit in-progress/completed/failure behavior. Do not report completion when resources remain. Handle Lambda timeout, retries and pagination. Avoid deleting other users' files shared with the deleted user.
3. Handle concurrent activity. Existing S3 upload URLs can remain valid for 15 minutes, and writes that passed authorization can finish after an account is locked. The final sweep must account for URL lifetime and bounded in-flight operations, or use a provably safe alternative. Access checks alone are not a transactional write barrier.
4. Clean S3 **versions and delete markers**, not only current objects, including orphaned objects and applicable legacy object keys. Handle partial batch errors. Cleanup owned file records, owned and received direct shares, owned and received folder shares, and folder-file key envelopes. Work out complete ownership/index access from current data structures; DynamoDB GSIs are eventually consistent, so an empty result alone does not prove cleanup is complete.
5. Address retention honestly. Tables have DynamoDB point-in-time recovery; backups and any S3 retention controls may retain historical information. Verify actual production settings before asserting immediate or permanent erasure.
6. Implement accessible profile settings UI with password, email code, final confirmation and progress/errors. The code check must not itself delete. Ensure secrets and verification codes never enter logs, URLs, analytics or documentation. Respect the project's zero-knowledge design.
7. Write meaningful tests for wrong/expired/replayed codes, canceled confirmation, concurrent password/account/session changes, retry and timeouts, in-flight writes, delayed object creation, multiple pages, old object versions/delete markers, S3 partial failures, index lag, re-registration races, and isolation from other users. Run local tests plus disposable-account integration tests in an isolated AWS environment before any live release.

## Useful source locations

Frontend: `QuantumVault-Frontend-v1/components/account-settings.tsx`, `components/dashboard.tsx`, `lib/api.ts`, `lib/auth-session.ts`, `lib/session-keys.ts`. Read `QuantumVault-Frontend-v1/AGENTS.md` and the relevant installed Next.js guide before editing frontend.

Backend: `backend/lambdas/request-verification.ts`, `verification-utils.ts`, `verify-account-deletion.ts`, `auth-utils.ts`, `login.ts`, `get-upload-url.ts`, `delete-file.ts`, `sharing.ts`, `folder-sharing.ts`, `folder-file-access.ts`; stack definitions in `backend/lib/backend-stack.ts`. Production-compatible baseline is the CloudShell folder described above.
