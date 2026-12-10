# QuantumVault Gmail verification setup

The Gmail SMTP implementation is prepared locally; it has not been deployed or tested against a real Gmail account. The separate backend package is based on the earlier release package, without the unfinished upload-recovery changes. Review its CloudFormation diff before deployment.

## 1. Prepare Gmail

1. Choose a Gmail account for sending QuantumVault signup codes. Enable 2-Step Verification on that Google account.
2. Open https://myaccount.google.com/apppasswords, create an app password named QuantumVault, and keep it private. Do not send it in chat or use your regular Gmail password. Google can revoke app passwords when the account password changes; replace it in Parameter Store if that happens. Some accounts do not allow app passwords.
3. Note the Gmail address; this will appear as the sender.

## 2. Store the app password in AWS

In AWS account 065882629402, region US East (N. Virginia), open Systems Manager → Parameter Store → Create parameter. Name it `/quantumvault/gmail-app-password`, select **Standard** tier and **SecureString**, choose the default AWS managed key `alias/aws/ssm`, and paste the app password into the value. Save it. Do not paste the secret into a CloudShell command or share it in chat. The backend needs access to this named parameter. The default key choice matters; a customer-managed KMS key requires additional permissions.

## 3. Prepare the backend package

Upload `quantumvault-gmail-verification-backend.zip` through CloudShell → Actions → Upload file. Then:

```bash
mkdir -p ~/qv-gmail-verification
unzip -o ~/quantumvault-gmail-verification-backend.zip -d ~/qv-gmail-verification
cd ~/qv-gmail-verification/backend
export AWS_REGION=us-east-1 AWS_DEFAULT_REGION=us-east-1
aws sts get-caller-identity --query Account --output text
npm ci
npm run build
```

Confirm the account is `065882629402`. Then insert the Gmail address, not the password:

```bash
QV_SENDER='youraddress@gmail.com'
npx cdk diff QuantumVaultFresh --parameters "VerificationSenderEmail=$QV_SENDER"
```

Share the diff for review before deploying. Stop if it shows replacement or deletion of existing storage, tables, API, or signing secret. Do not publish the backend alone: it requires the matching frontend signup flow. Publishing the full local branch is also unsafe because it includes an unrelated upload recovery flow requiring another backend update. A production-compatible frontend release must be prepared and reviewed.

## 4. After coordinated deployment

Test sending to a controlled inbox and verify registration, resend, expiry and incorrect-code handling. SMTP access from the deployed Lambda and actual inbox delivery are not yet verified. Gmail's sending limits and spam filtering apply, and an app password grants access to the Google account's mail. Consider a separate sender account and revoke the password if compromised. AWS and KMS charges can apply; standard Parameter Store parameters have no additional Parameter Store charge under standard throughput.
