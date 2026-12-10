# QuantumVault email verification: AWS setup

This package is based on the `main` backend used by the live website plus the email-verification changes. It does not contain the separate upload/deletion recovery deployment that is waiting for the Lambda quota increase. The proposed changes still need review against the actual CloudFormation stack before deployment.

## 1. Configure Amazon SES

1. In AWS account `065882629402`, select **US East (N. Virginia), us-east-1**.
2. Open **Amazon Simple Email Service (SES) → Verified identities → Create identity**.
3. Choose an email address you control, create the identity, and click the verification link AWS emails you. A verified domain is another option if you have one and can set its DNS records.
4. Open **SES → Account dashboard** and check whether this region is in the sandbox. Sandbox accounts can send to verified recipient addresses only; for general public sign-ups, request SES production access for **transactional** email. AWS decides whether to approve the request.
5. Keep the exact verified sender address available for the next step. Do not send anyone your AWS password or secret keys.

## 2. Prepare CloudShell

Upload `quantumvault-email-verification-backend.zip` through CloudShell's **Actions → Upload file**. Then run:

```bash
mkdir -p ~/qv-email-verification
unzip -o ~/quantumvault-email-verification-backend.zip -d ~/qv-email-verification
cd ~/qv-email-verification/backend
export AWS_REGION=us-east-1 AWS_DEFAULT_REGION=us-east-1
aws sts get-caller-identity --query Account --output text
df -h ~
npm ci
npm run build
```

The account number must be `065882629402`. If CloudShell has insufficient disk space, inspect existing files before removing anything.

## 3. Inspect the proposed AWS changes

Set the sender to the SES-verified address you own, replacing the example:

```bash
QV_SENDER='your-verified-address@example.com'
npx cdk diff QuantumVaultFresh --parameters "VerificationSenderEmail=$QV_SENDER"
```

Send the output for review before deploying. In particular, do not proceed if it shows replacement or deletion of the existing storage bucket, user/file/share tables, API, or signing secret. The exact deployed stack must be compared; synthesis alone cannot prove this.

## 4. Coordinate the release

Do not deploy the verification backend by itself and leave the old live website running: the new registration endpoint requires a code, while the old website does not send one. Existing account sign-in is intended to keep working, but new sign-ups will be unavailable until the matching website is published. Plan a short sign-up maintenance window and publish the matching frontend immediately after the reviewed backend update. First test SES delivery and registration with a controlled inbox; check invalid, expired, resend and successful codes. Do not deploy the local recovery version of the backend until its own quota and release checks are resolved.

The current local website also contains the separate upload recovery flow, which requires a newer backend than the live stack. Prepare a production-compatible frontend release rather than publishing the entire local branch unchanged.

SES charges and other AWS charges can apply; verify account allowances and pricing in AWS. DynamoDB TTL is cleanup only; the verification server enforces code expiry itself.
