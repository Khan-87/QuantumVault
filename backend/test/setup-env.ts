process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret';
process.env.USERS_TABLE = 'QuantumVault-Users-Test';
process.env.FILES_TABLE = 'QuantumVault-Files-Test';
process.env.BUCKET_NAME = 'quantumvault-test-bucket';
process.env.AWS_REGION = process.env.AWS_REGION || 'us-east-1';
process.env.AWS_ACCESS_KEY_ID = process.env.AWS_ACCESS_KEY_ID || 'AKIAIOSTESTKEY000000';
process.env.AWS_SECRET_ACCESS_KEY = process.env.AWS_SECRET_ACCESS_KEY || 'test-secret-access-key';

process.env.RECOVERY_STATE_TABLE = 'QuantumVault-Recovery-Test';
process.env.VERIFICATION_TABLE = 'QuantumVault-Verification-Test';
process.env.VERIFICATION_SENDER = 'verified@example.com';

process.env.GMAIL_PASSWORD_PARAMETER = '/quantumvault/gmail-app-password';
