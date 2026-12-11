# QuantumVault two-step verification handoff

Updated 10 December 2026. This is the current task handoff for a new Codex model.

## Project and workspace

The active project is `/home/krazy/Documents/QuantumVault`. The old workspace path under `/home/krazy/.gemini/antigravity-ide/scratch/QuantumVault` is stale. The working tree has many pre-existing tracked and untracked changes; preserve them, inspect status, and never reset or clean them. The user explicitly requires zero-knowledge file encryption: no password, recovery key, or plaintext file key should be sent to the server.

## User's agreed feature

The user wants optional two-step sign-in, with two independently configurable settings:

| Email code | Authenticator app | Sign-in requirement |
| --- | --- | --- |
| Off | Off | Password only |
| On | Off | Password and email code |
| Off | On | Password and authenticator code |
| On | On | Password and both codes |

Start with email verification, then add authenticator apps to the same shared sign-in flow. The Settings page should show separate toggles. Enabling a toggle opens a centered setup popup like the existing change-password popup and must not enable the method until verified. Authenticator setup supports the user's choice of compatible app, with QR code and manual secret. Provide one-use backup codes for authenticator loss; a backup code substitutes only for the authenticator, not an enabled email step. Disabling a method must require current password and appropriate verification. Existing accounts must remain functional with both toggles off.

## Current work and exact status

Only preliminary standalone primitives exist. No toggle, setup popup, backup-code flow, email sign-in challenge handler, email delivery for sign-in, login enforcement, recovery integration, or AWS deployment has been implemented. Do not claim the feature is working or publish an incomplete UI.

- `backend/lambdas/totp.ts` and `backend/test/totp.test.ts`: standalone base32, RFC 6238 SHA-1 TOTP, matching-counter/replay helper, AES-GCM secret encryption helper. Four focused mocked/local tests passed, including RFC vectors. **Review the cryptographic design and use a separate properly managed master key** before integration; its helper currently derives an encryption key from a caller-provided string and is not wired to a key-management system. Do not assume it has been security audited.
- `backend/lambdas/signin-verification.ts` and `backend/test/signin-verification.test.ts`: random opaque challenge IDs, random 8-digit codes, account-and-challenge-bound HMAC digests, constant-time digest comparison. Two focused tests passed. These are helpers only: there is no persistence, expiry, attempt limiting, mail delivery, atomic consumption, or session issuance yet.
- Existing login `backend/lambdas/login.ts` verifies the password-derived auth hash and immediately returns a JWT and key backup. It must not issue a JWT or return protected key backup before every enabled factor succeeds. Existing frontend session creation is `QuantumVault-Frontend-v1/lib/auth-session.ts`, `lib/api.ts` and `components/login-view.tsx`.
- `QuantumVault-Frontend-v1/components/account-settings.tsx` currently displays a disabled 2FA placeholder. Preserve the current Delete account placement; user explicitly said not to move it. Read frontend `AGENTS.md` and the relevant installed Next documentation before editing.
- `backend/lambdas/recover-password.ts` currently checks email recovery code and the user's file recovery key verifier, then can reset the password. Recovery and 2FA reset must be designed explicitly so the new sign-in factor is not silently removed/bypassed. Do not conflate file recovery keys and authenticator backup codes. Protect all alternate authentication paths and session persistence; enabling 2FA should invalidate prior sessions or explicitly address their security. Account deletion, password-change reauthentication, and sharing should be considered.
- `backend/lambdas/request-verification.ts` has existing registration, password-change, recovery and account-deletion email flows. Codes are isolated by purpose. Signup was locally changed to return `Email already exists.` for an existing address; this change has NOT been deployed. The tested small update package is `artifacts/signup-existing-email.zip`; do not accidentally overwrite or omit it in a release.

## Security and implementation work remaining

1. Design and implement email enrollment/disable with reauthentication, expiry, attempt limits, resend limits, and atomic conditional updates bound to account generation and session. The user specifically wants email sent at every new sign-in, not at every refresh. Existing persisted valid sessions must not bypass a newly enabled factor; implement/verify session revocation.
2. Implement a password-authenticated but non-session sign-in challenge, tied to the account generation and relevant current factor configuration. Never treat the challenge as an ordinary session token. Email must not result in sign-in until code verification and atomic consumption succeed. Protect against account enumeration as appropriate, code replay, concurrent requests, stale challenge, tampering, brute-force and lost responses; rate-limit both password attempts and code attempts. Avoid storing plaintext password or hash in browser persistence or logs.
3. Design recovery and sensitive-action handling. Ensure password reset and 2FA disable do not unintentionally bypass all enabled factors. Define user-visible lost-email and lost-authenticator outcomes and ensure recoverability without undermining zero-knowledge. Do not ship an unenforced toggle.
4. Test signup, existing users, email-only, authenticator-only, both-on, both-off, toggles, cancellation, wrong/replayed/expired codes, rate limits, races, recovery, old tokens, account deletion, and access to pre-existing encrypted files. Local mocks are not proof of AWS IAM, scheduling, SMTP or browser end-to-end behavior.
5. After email-only is safe, implement authenticator setup and backup codes, then combined-factor tests. Build a production-compatible backend release from the current deployed baseline; do not deploy the full local CDK stack, which includes unrelated file-deletion recovery infrastructure. Review a real CloudFormation change set and deploy backend before exposing settings. First use disposable accounts in an isolated environment.

## AWS / frontend state (reported by user, not independently verified)

- AWS account `065882629402`, region `us-east-1`; CloudFormation production stack `QuantumVaultFresh`. API `https://g0d5ca251b.execute-api.us-east-1.amazonaws.com/prod/`. Production website `https://quantumvault0.netlify.app/`.
- User reported a successful deployment of `artifacts/qv-account-deletion-deploy.zip`, including deletion/email reuse, to `QuantumVaultFresh` after reviewing a CloudFormation change set. **Earlier sections in PROJECT-DESCRIPTION.md and docs/account-deletion-release.md still say deletion is local-only and are stale.** No full end-to-end deletion and email re-registration test has been confirmed. Password recovery backend had previously been user-deployed; current frontend production status requires verification.
- Gmail SMTP sender parameter reported as `quantumvault.project@gmail.com`; Gmail password remains in SSM. Never request secrets in chat or log them. Previous secrets appeared in earlier conversation; do not reproduce or use them.
- Production table names begin `QuantumVaultFresh-`. The user identified seven empty tables from the rolled-back `QuantumVaultStep2Isolated` test stack; actual deletion status should be verified. Do not delete production tables or resources without explicit review.
- Local preview uses port 3001 with `QV_LOCAL_PREVIEW=1`, `QV_PREVIEW_API_URL=https://g0d5ca251b.execute-api.us-east-1.amazonaws.com/prod/`, `NEXT_PUBLIC_API_URL=/api-proxy/`. It connects to production AWS, so do not perform destructive tests with real accounts.
- Local copy is outside the previous session's writable roots. Previous agent staged files in `/tmp`, ran tests, and applied reviewed changes with explicit sandbox escalation, avoiding overwrites of user changes. Respect the current session's actual permissions.

## Latest finding: file sharing permissions

The user asked whether a shared file can be set to view-only. The current `QuantumVault-Frontend-v1/components/share-dialog.tsx` provides a disabled Access selector showing **View and download** only. The deployed-compatible backend represents legacy permission `view` as view plus download; do not describe it as view-only. Local versioned permission helpers exist but are not exposed as a working end-to-end feature. No new implementation of view-only sharing was requested; the active task remains the email-first, optional two-step verification feature. Even a future preview-only mode cannot prevent screenshots or other copies.

## Update: 10 December 2026 — email verification implementation

Email sign-in and settings code now exists locally; it is not deployed. `two-step-email.ts`, `two-step-settings.ts`, and updated `login.ts` implement challenge issuance, rate limits, email delivery, one-use transactional completion, account/session binding, setting changes, and session-version increment. The frontend settings toggle, sign-in challenge, and session-based password reauthentication are implemented. Authenticator setup, combined factors and backup codes remain unimplemented; the code fails closed if an authenticator is marked enabled.

Focused tests passed (20 email backend tests, session revocation/recovery tests, and frontend verification and encrypted identity restoration tests). A wider run had 147 passing and one failing infrastructure count assertion; the count was updated from 21 to 22 for the settings handler and both infrastructure tests passed on rerun. Local frontend type checking passed. These are mocks, not an actual AWS/SMTP/browser end-to-end test. Sign-in recovery retains email 2FA and therefore still requires mailbox access.

The temporary `/tmp/qv-email-release` candidate was generated from `artifacts/qv-account-deletion-deploy.zip`, not the complete local stack. Local synthesis comparison showed login handler and permissions changes, new settings handler/endpoint and API deployment, and the separately requested signup-existing-email handler change. No AWS comparison/change set, disposable-account test, production deployment, or release zip has been completed. User prefers one final production deployment after authenticator work. Before release, review the final combined package against the actual deployed stack and test with disposable accounts in a suitable isolated backend.

## Isolated AWS email test and cleanup

The user deployed the separate `QuantumVaultEmail2FATest` stack in us-east-1 after disabling the CDK API Gateway account-wide CloudWatch role. On 10 December 2026 they reported passing real SMTP delivery, email setup and sign-in codes, rejection of incorrect and replayed codes, withholding keys before verification, and revocation of the previous session. The test used a manually seeded disposable user with dummy key data; it did not cover browser interaction, actual encrypted file decryption, password recovery, or production infrastructure. The test account was removed. The user subsequently destroyed the stack and CloudFormation reported that it no longer exists. Individual retained or service-created logs were not checked. The isolated package on disk was corrected to disable the API Gateway account-wide CloudWatch role; any previously uploaded copy still needs that correction.

The user wants authenticator implementation postponed until they explicitly request it and prefers a single final production deployment once both methods are ready. The current email feature is local and not production-deployed. Remaining validation includes actual browser flow and a real isolated test of enabling/disabling, recovery and access to an existing encrypted file. The AWS test does not establish those. Generate and review the eventual combined deployment from the deployed baseline, not the unrelated full local stack; the user operates CloudShell.

## Authenticator work started

The user approved starting authenticator setup. Added `backend/lambdas/authenticator-codes.ts` and `backend/lambdas/authenticator-verification.ts`, with tests. These generate a TOTP provisioning URI and 10 random 80-bit backup codes, bind backup-code digests to an account, and return a TOTP counter update or backup-code removal for atomic application. These are isolated primitives: **no code yet commits the returned changes, and authenticator enrollment, login, disabling, combined-factor verification, QR interface, managed encryption key and recovery integration are not implemented.** The current email handlers deliberately reject accounts marked `totpEnabled`; preserve that fail-closed behavior until an integrated, tested replacement exists. The existing email verification feature is not live. Do not mark the overall task complete or deploy these primitives.

## Authenticator integration update

The prior 'no code yet' note above is superseded. Local implementation now wires authenticator enrollment, password-confirmed disabling, and sign-in for email-only, authenticator-only, both, or neither. Setup returns a local QR provisioning URI and one-time backup codes; an app code must be verified before an atomic transaction activates the factor and increments the session version. The login transaction consumes the challenge and atomically updates the TOTP counter or removes a backup-code digest. The frontend displays setup, downloads backup codes, and asks for the enabled factors. A separate retained Secrets Manager key is provisioned for authenticator secrets and backup-code digests; loss or replacement of this key makes existing authenticators and backup codes unusable, so never replace or delete it casually. This key is independent of file-encryption keys; Secrets Manager may incur costs.

Focused local tests and a static frontend build have run; consult the current turn for final results. The actual browser-to-AWS authenticator flow, QR scan with a real app, combined email+authenticator operation, recovery with enabled factors, real DynamoDB concurrency, production CDK change set and production deployment have not yet been verified. This is not a security audit. An isolated email-only SMTP test passed earlier. The whole local CDK stack contains unrelated resources and should not be deployed wholesale. A combined candidate based on the reported deployed account-deletion package is being prepared under `/tmp/qv-combined-2fa-review`; the actual deployed state still requires CloudShell review. Avoid releasing a new toggle until backend, frontend and isolated end-to-end testing are ready.

## Combined release review (later update)

Focused local checks passed: 48 backend tests covering authenticator/email flows, session revocation and recovery; 10 frontend API/session/recovery tests; frontend static production build; and both local infrastructure tests. A review-only backend archive is at `artifacts/qv-combined-two-step-review.zip` and was synthesized from the reported deployed account-deletion baseline; it has not been compared against the actual live AWS stack. Local template comparison shows new authenticator master secret, settings handler and API endpoint, login updates and the previously requested existing-email signup change. Do not deploy the review package without actual AWS diff/change-set review and isolated end-to-end testing. A separate disposable authenticator test package is being prepared; do not share OTPs or setup keys in chat. No live deployment was made.

The independently synthesized disposable authenticator test package is `artifacts/qv-authenticator-isolated-test.zip`. It creates only the separate `QuantumVaultAuthenticatorTest` stack, with the API Gateway account-wide CloudWatch role disabled. Its script uses a temporary account, an authenticator setup key and real email, then removes the account. The test stack and its secrets are intended to be destroyed afterward. The package has not been deployed or run; review the real AWS diff first. The script does not validate the actual browser, file decryption, recovery, or concurrent DynamoDB replay.

## Isolated authenticator test IAM fix

The user deployed the isolated `QuantumVaultAuthenticatorTest` stack and confirmed enrollment worked. Sign-in then returned `AccessDeniedException` from the login function. The login transaction updates the user table to consume the authenticator counter or backup code; the login role previously only had read access to that table. Added `dynamodb:UpdateItem` scoped to the users table to the local stack and review/test packages. This diagnosis is based on the operation and existing IAM diff; the real AWS retest is still needed. Do not deploy the combined package until the retest and remaining browser/recovery checks succeed.
