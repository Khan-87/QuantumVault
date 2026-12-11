# Zero-knowledge password recovery — local implementation, not deployed

Updated 10 December 2026.

## User flow

New signup asks the user to download a random recovery key and acknowledge saving it before creating the account. The same registration transaction stores the password backup and an independently encrypted recovery backup. Existing users enable recovery in Settings while signed in, confirming their current password and saving a key first. Already-enabled accounts cannot replace their key through this first-time setup.

Forgot password on sign-in (and in Settings) requests an email code. The user supplies the code, their saved recovery key and a new password. The browser decrypts and verifies the existing ML-KEM private key and encrypts it under the new password. The identity and existing file keys are preserved. Email access alone cannot recover files. Accounts without a previously saved recovery key must enable recovery while they can still sign in.

The recovery key and decrypted private key never go to AWS. AWS stores the encrypted backup and a bcrypt hash of a separately derived, domain-separated verifier. Recovery uses 8-digit codes, 10-minute expiry, attempt limits, a resend cooldown and IP request limits. The reset transaction consumes the code, changes the password backup and advances the account session version together. No reset-link bearer token is implemented; the implemented flow uses a typed email code plus the recovery key.

## Session behavior

Every protected handler uses `verifyAccountSession`: signature/expiry check followed by a strongly consistent Users lookup. Legacy accounts and JWTs without a session version use zero. Login issues the stored version. A recovered account increments its version, rejecting old JWTs on subsequent authenticated requests. Missing accounts and failed lookups fail closed.

This does not erase previously decrypted data, revoke already issued S3 signed URLs, or cancel requests that passed authorization before the reset. Recovery-key rotation and a user-facing list of sessions are not included.

## Release procedure

1. Review the current repository and production stack before packaging. The local CDK stack contains unrelated, historically undeployed deletion-recovery changes. Do **not** blindly deploy the whole local stack.
2. In a production-compatible backend baseline, include the two recovery handlers, routes (`POST /auth/setup-recovery`, `POST /auth/recover-password`), recovery email purpose, registration recovery fields, session-version login claim, and the session guard in every protected handler. Include Users-table read permissions for ListFilesHandler and UpdateMetadataHandler; review the other existing grants. The recovery handler needs Users and Verification transaction permissions. Setup needs Users read/write. Use the existing Gmail SSM parameter and sender; no new email provider is required.
3. Run backend checks, synthesize and inspect `cdk diff QuantumVaultFresh`. Reject unrelated resource deletion/replacement and unexpected changes. Deploy backend changes before the frontend. New version claims must be checked by **every** protected deployed handler before recovery is enabled for users. Rolling deployments can temporarily contain mixed handler versions; do not release the recovery UI until deployment completes.
4. Publish the compatible frontend only after backend completion. Existing signup clients remain supported; new clients require saving the recovery key. Older accounts do not require a table-wide migration.
5. Using a disposable account, enable/download recovery, upload a small file and share it. Request the recovery code, reset with the saved key, then verify the new password and existing file/sharing access. Confirm the old password fails and an old token gets 401 across protected routes. Confirm wrong/expired/replayed codes and a wrong key fail. Check the original file bytes, not just filenames. Verify recovery setup persists and cannot be overwritten.
6. Perform a separate new-signup test: save the key during signup and recover without doing Settings setup. Confirm actual Gmail delivery, deployed Lambda IAM and logs. Never paste recovery keys, passwords, codes or tokens into logs or documentation.

Local automated tests use mocked AWS services. They do not prove deployed IAM, real DynamoDB transactions, Gmail delivery, or browser interaction against production. A production build is not an end-to-end live test.
