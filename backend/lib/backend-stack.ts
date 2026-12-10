import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as path from 'path';
import * as events from 'aws-cdk-lib/aws-events';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as targets from 'aws-cdk-lib/aws-events-targets';

export interface BackendStackProps extends cdk.StackProps {
  frontendOrigin?: string;
}
export class BackendStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: BackendStackProps) {
    super(scope, id, props);
    const frontendOrigin = props?.frontendOrigin || 'https://quantumvault0.netlify.app';
    const verificationSender = new cdk.CfnParameter(this, 'VerificationSenderEmail', {
      type: 'String', description: 'Gmail address used to send verification codes',
      allowedPattern: '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$',
    });

    const gmailPasswordParameter = new cdk.CfnParameter(this, 'GmailPasswordParameterName', {
      type: 'String', default: '/quantumvault/gmail-app-password',
      allowedPattern: '^/[a-zA-Z0-9_./-]+$', description: 'Existing SSM SecureString parameter containing the Gmail app password',
    });

    // ─── 1. S3 Bucket for Encrypted Storage ─────────────────────────────────
    const storageBucket = new s3.Bucket(this, 'QuantumVaultStorage', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      versioned: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      cors: [
        {
          allowedMethods: [
            s3.HttpMethods.GET,
            s3.HttpMethods.POST,
            s3.HttpMethods.PUT,
            s3.HttpMethods.DELETE,
            s3.HttpMethods.HEAD,
          ],
          allowedOrigins: [frontendOrigin],
          allowedHeaders: ['*'],
          exposedHeaders: ['ETag'],
        },
      ],
    });

    // ─── 2. DynamoDB Tables ─────────────────────────────────────────────────
    const usersTable = new dynamodb.Table(this, 'QuantumVaultUsersV2', {
      partitionKey: { name: 'email', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // New Files table: fileId as PK, with GSI on ownerID for listing user's files
    const filesTable = new dynamodb.Table(this, 'QuantumVaultFilesV2', {
      partitionKey: { name: 'fileId', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // GSI to query files by ownerID (user's email)
    filesTable.addGlobalSecondaryIndex({
      indexName: 'ownerID-index',
      partitionKey: { name: 'ownerID', type: dynamodb.AttributeType.STRING },
    });
    const sharesTable = new dynamodb.Table(this, 'QuantumVaultShares', {
      partitionKey: { name: 'fileId', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'recipient', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });
    sharesTable.addGlobalSecondaryIndex({ indexName: 'recipient-index', partitionKey: { name: 'recipient', type: dynamodb.AttributeType.STRING } });
    sharesTable.addGlobalSecondaryIndex({ indexName: 'owner-index', partitionKey: { name: 'ownerEmail', type: dynamodb.AttributeType.STRING } });

    const folderSharesTable = new dynamodb.Table(this, 'QuantumVaultFolderShares', {
      partitionKey: { name: 'shareId', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'recipient', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });
    folderSharesTable.addGlobalSecondaryIndex({ indexName: 'recipient-index', partitionKey: { name: 'recipient', type: dynamodb.AttributeType.STRING } });

    const folderFileKeysTable = new dynamodb.Table(this, 'QuantumVaultFolderFileKeys', {
      partitionKey: { name: 'fileId', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'grantId', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    const verificationTable = new dynamodb.Table(this, 'EmailVerificationChallenges', {
      partitionKey: {name: 'id', type: dynamodb.AttributeType.STRING},
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'expiresAt',
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // ─── 3. Shared Environment Variables ────────────────────────────────────
    // Never ship a hard-coded signing key. CDK generates a random secret and
    // injects it as a CloudFormation dynamic reference at deploy time.
    const jwtSecret = new secretsmanager.Secret(this, 'JwtSigningSecret', {
      description: 'HS256 signing secret for QuantumVault API tokens',
      generateSecretString: {
        excludePunctuation: true,
        passwordLength: 48,
      },
    });

    const enumerationSecret = new secretsmanager.Secret(this, 'EnumerationSecret', { generateSecretString: { passwordLength: 48, excludePunctuation: true } });

    const environment = {
      FRONTEND_ORIGIN: frontendOrigin,
      USERS_TABLE: usersTable.tableName,
      FILES_TABLE: filesTable.tableName,
      SHARES_TABLE: sharesTable.tableName,
      FOLDER_SHARES_TABLE: folderSharesTable.tableName,
      FOLDER_FILE_KEYS_TABLE: folderFileKeysTable.tableName,
      BUCKET_NAME: storageBucket.bucketName,
      JWT_SECRET: jwtSecret.secretValue.unsafeUnwrap(),
    };

    const bundling = {
      minify: true,
      sourceMap: true,
      externalModules: ['@aws-sdk/*'],
    };
    const depsLockFilePath = path.join(__dirname, '../package-lock.json');

    // ─── 4. Lambda Functions ────────────────────────────────────────────────

    // Auth Lambdas
    const getSaltLambda = new NodejsFunction(this, 'GetSaltHandler', {
      entry: path.join(__dirname, '../lambdas/get-salt.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X,
      environment: { FRONTEND_ORIGIN: frontendOrigin, USERS_TABLE: usersTable.tableName, ENUMERATION_SECRET: enumerationSecret.secretValue.unsafeUnwrap() },
      bundling,
      depsLockFilePath,
    });

    const registerLambda = new NodejsFunction(this, 'RegisterHandler', {
      entry: path.join(__dirname, '../lambdas/register.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X,
      environment: {...environment, VERIFICATION_TABLE: verificationTable.tableName},
      bundling,
      depsLockFilePath,
    });

    const requestVerificationLambda = new NodejsFunction(this, 'RequestVerificationHandler', {
      entry: path.join(__dirname, '../lambdas/request-verification.ts'), handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X,
      timeout: cdk.Duration.seconds(15),
      environment: {FRONTEND_ORIGIN: frontendOrigin, USERS_TABLE: usersTable.tableName, VERIFICATION_TABLE: verificationTable.tableName, VERIFICATION_SENDER: verificationSender.valueAsString, GMAIL_PASSWORD_PARAMETER: gmailPasswordParameter.valueAsString, JWT_SECRET: jwtSecret.secretValue.unsafeUnwrap()},
      bundling: {...bundling, externalModules: ['@aws-sdk/client-dynamodb', '@aws-sdk/lib-dynamodb']}, depsLockFilePath,
    });
    verificationTable.grantReadWriteData(registerLambda);
    verificationTable.grantReadWriteData(requestVerificationLambda);
    usersTable.grantReadData(requestVerificationLambda);
    requestVerificationLambda.addToRolePolicy(new iam.PolicyStatement({actions: ['ssm:GetParameter'], resources: [cdk.Fn.join('', ['arn:', cdk.Aws.PARTITION, ':ssm:', cdk.Aws.REGION, ':', cdk.Aws.ACCOUNT_ID, ':parameter', gmailPasswordParameter.valueAsString])]}));

    const loginLambda = new NodejsFunction(this, 'LoginHandler', {
      entry: path.join(__dirname, '../lambdas/login.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X,
      environment,
      bundling,
      depsLockFilePath,
    });

    // File Lambdas
    const getUploadUrlLambda = new NodejsFunction(this, 'GetUploadUrlHandler', {
      entry: path.join(__dirname, '../lambdas/get-upload-url.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X,
      environment,
      bundling,
      depsLockFilePath,
    });

    const listFilesLambda = new NodejsFunction(this, 'ListFilesHandler', {
      entry: path.join(__dirname, '../lambdas/list-files.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X,
      environment,
      bundling,
      depsLockFilePath,
    });

    const confirmUploadLambda = new NodejsFunction(this, 'ConfirmUploadHandler', {
      entry: path.join(__dirname, '../lambdas/confirm-upload.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X,
      environment,
      bundling,
      depsLockFilePath,
    });

    const getDownloadUrlLambda = new NodejsFunction(this, 'GetDownloadUrlHandler', {
      entry: path.join(__dirname, '../lambdas/get-download-url.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X,
      environment,
      bundling,
      depsLockFilePath,
    });

    const deleteFileLambda = new NodejsFunction(this, 'DeleteFileHandler', {
      entry: path.join(__dirname, '../lambdas/delete-file.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X,
      environment,
      bundling,
      depsLockFilePath,
    });

    const changePasswordLambda = new NodejsFunction(this, 'ChangePasswordHandler', {
      timeout: cdk.Duration.minutes(2),
      entry: path.join(__dirname, '../lambdas/change-password.ts'), handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X, environment: {...environment, VERIFICATION_TABLE: verificationTable.tableName}, bundling, depsLockFilePath,
    });
    const updateMetadataLambda = new NodejsFunction(this, 'UpdateMetadataHandler', {
      entry: path.join(__dirname, '../lambdas/update-metadata.ts'), handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X, environment, bundling, depsLockFilePath,
    });
    const vaultStateLambda = new NodejsFunction(this, 'VaultStateHandler', {
      entry: path.join(__dirname, '../lambdas/vault-state.ts'), handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X, environment, bundling, depsLockFilePath,
    });
    const sharingLambda = new NodejsFunction(this, 'SharingHandler', {
      entry: path.join(__dirname, '../lambdas/sharing.ts'), handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X, environment, bundling, depsLockFilePath,
    });
    const folderSharingLambda = new NodejsFunction(this, 'FolderSharingHandler', {
      entry: path.join(__dirname, '../lambdas/folder-sharing.ts'), handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X, environment, bundling, depsLockFilePath,
    });
    const folderFileAccessLambda = new NodejsFunction(this, 'FolderFileAccessHandler', {
      entry: path.join(__dirname, '../lambdas/folder-file-access.ts'), handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X, environment, bundling, depsLockFilePath,
    });
    folderFileKeysTable.grantReadWriteData(folderFileAccessLambda);
    folderFileKeysTable.grantReadData(getDownloadUrlLambda);
    folderSharesTable.grantReadData(folderFileAccessLambda);
    folderSharesTable.grantReadData(getDownloadUrlLambda);
    usersTable.grantReadData(getDownloadUrlLambda);
    filesTable.grantReadData(folderFileAccessLambda);
    usersTable.grantReadData(folderFileAccessLambda);
    folderSharesTable.grantReadWriteData(folderSharingLambda);
    usersTable.grantReadData(folderSharingLambda);
    sharesTable.grantReadWriteData(sharingLambda);
    sharesTable.grantReadData(getDownloadUrlLambda);
    filesTable.grantReadData(sharingLambda);
    usersTable.grantReadData(sharingLambda);
    usersTable.grantReadWriteData(vaultStateLambda);
    usersTable.grantReadWriteData(changePasswordLambda);
    verificationTable.grantReadWriteData(changePasswordLambda);
    filesTable.grantWriteData(updateMetadataLambda);
    filesTable.grantReadData(updateMetadataLambda);

    // ─── 5. Grant Permissions ───────────────────────────────────────────────
    usersTable.grantReadData(getSaltLambda);
    usersTable.grantReadWriteData(registerLambda);
    usersTable.grantReadData(loginLambda);

    filesTable.grantReadWriteData(getUploadUrlLambda);
    filesTable.grantReadData(listFilesLambda);
    filesTable.grantReadWriteData(confirmUploadLambda);
    usersTable.grantReadWriteData(confirmUploadLambda);
    filesTable.grantReadData(getDownloadUrlLambda);

    usersTable.grantReadWriteData(getUploadUrlLambda);
    usersTable.grantReadWriteData(deleteFileLambda);
    filesTable.grantReadData(deleteFileLambda);
    storageBucket.grantPut(getUploadUrlLambda);
    storageBucket.grantRead(getDownloadUrlLambda);
    storageBucket.grantRead(confirmUploadLambda);

    filesTable.grantReadWriteData(deleteFileLambda);
    storageBucket.grantReadWrite(deleteFileLambda);
    const recoveryStateTable = new dynamodb.Table(this, 'FileRecoveryState', {
      partitionKey: {name: 'jobId', type: dynamodb.AttributeType.STRING},
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      pointInTimeRecoverySpecification: {pointInTimeRecoveryEnabled: true},
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });
    const recoveryLambda = new NodejsFunction(this, 'RecoverFileDeletionsHandler', {
      entry: path.join(__dirname, '../lambdas/recover-file-deletions.ts'),
      handler: 'handler', runtime: lambda.Runtime.NODEJS_24_X, environment: {...environment, RECOVERY_STATE_TABLE: recoveryStateTable.tableName}, bundling, depsLockFilePath,
      timeout: cdk.Duration.minutes(15), reservedConcurrentExecutions: 1,
    });
    recoveryStateTable.grantReadWriteData(recoveryLambda);
    filesTable.grantReadWriteData(recoveryLambda);
    usersTable.grantReadWriteData(recoveryLambda);
    storageBucket.grantReadWrite(recoveryLambda);
    // S3 reports a missing key as 403 without ListBucket.
    for (const fn of [deleteFileLambda, recoveryLambda]) {
      storageBucket.grantDelete(fn);
      fn.addToRolePolicy(new iam.PolicyStatement({actions: ['s3:ListBucket'], resources: [storageBucket.bucketArn]}));
    }
    const recoveryRule = new events.Rule(this, 'RecoverFileDeletionsSchedule', {
      schedule: events.Schedule.rate(cdk.Duration.minutes(15)),
      targets: [new targets.LambdaFunction(recoveryLambda)],
    });


    // ─── 6. API Gateway ────────────────────────────────────────────────────
    const api = new apigateway.RestApi(this, 'QuantumVaultApi', {
      restApiName: 'QuantumVault Security API',
      deployOptions: { throttlingRateLimit: 20, throttlingBurstLimit: 40 },
      defaultCorsPreflightOptions: {
        allowOrigins: [frontendOrigin],
        allowMethods: apigateway.Cors.ALL_METHODS,
        allowHeaders: apigateway.Cors.DEFAULT_HEADERS,
      },
    });

    const vaultState = api.root.addResource('vault-state');
    vaultState.addMethod('GET', new apigateway.LambdaIntegration(vaultStateLambda));
    vaultState.addMethod('PUT', new apigateway.LambdaIntegration(vaultStateLambda));
    const folderShares = api.root.addResource('folder-shares');
    folderShares.addResource('received').addMethod('GET', new apigateway.LambdaIntegration(folderSharingLambda));
    const folderShare = folderShares.addResource('{folderId}');
    for (const method of ['GET', 'POST', 'DELETE']) folderShare.addMethod(method, new apigateway.LambdaIntegration(folderSharingLambda));
    const folderFile = folderShare.addResource('files').addResource('{fileId}');
    for (const method of ['POST', 'DELETE']) folderFile.addMethod(method, new apigateway.LambdaIntegration(folderFileAccessLambda));
    const shares = api.root.addResource('shares');
    shares.addResource('recipient').addMethod('GET', new apigateway.LambdaIntegration(sharingLambda));
    shares.addResource('received').addMethod('GET', new apigateway.LambdaIntegration(sharingLambda));
    shares.addResource('sent').addMethod('GET', new apigateway.LambdaIntegration(sharingLambda));

    // /auth routes
    const auth = api.root.addResource('auth');
    auth.addResource('request-verification').addMethod('POST', new apigateway.LambdaIntegration(requestVerificationLambda));
    auth.addResource('salt').addMethod('GET', new apigateway.LambdaIntegration(getSaltLambda));
    auth.addResource('register').addMethod('POST', new apigateway.LambdaIntegration(registerLambda));
    auth.addResource('change-password').addMethod('POST', new apigateway.LambdaIntegration(changePasswordLambda));
    auth.addResource('login').addMethod('POST', new apigateway.LambdaIntegration(loginLambda));

    // /files routes
    const files = api.root.addResource('files');
    files.addMethod('GET', new apigateway.LambdaIntegration(listFilesLambda));
    // v2 contract: create the record and receive a pre-signed PUT URL.
    files.addMethod('POST', new apigateway.LambdaIntegration(getUploadUrlLambda));

    const fileById = files.addResource('{fileId}');
    const fileShares = fileById.addResource('shares');
    for (const method of ['GET', 'POST', 'DELETE']) fileShares.addMethod(method, new apigateway.LambdaIntegration(sharingLambda));
    fileById.addResource('metadata').addMethod('POST', new apigateway.LambdaIntegration(updateMetadataLambda));
    fileById.addMethod('DELETE', new apigateway.LambdaIntegration(deleteFileLambda));
    fileById
      .addResource('confirm')
      .addMethod('POST', new apigateway.LambdaIntegration(confirmUploadLambda));
    fileById
      .addResource('download')
      .addMethod('GET', new apigateway.LambdaIntegration(getDownloadUrlLambda));

    // Legacy aliases kept so old clients fail with a clear API response rather
    // than a 403 from API Gateway. They share the same v2 handlers.
    files.addResource('upload-url').addMethod('POST', new apigateway.LambdaIntegration(getUploadUrlLambda));
    files.addResource('confirm').addMethod('POST', new apigateway.LambdaIntegration(confirmUploadLambda));
    files.addResource('download-url').addMethod('POST', new apigateway.LambdaIntegration(getDownloadUrlLambda));
    files.addResource('delete').addMethod('POST', new apigateway.LambdaIntegration(deleteFileLambda));

    // ─── Stack Outputs ──────────────────────────────────────────────────────
    if (props?.frontendOrigin === 'http://127.0.0.1:3001') {
      new cdk.CfnOutput(this, 'RecoveryFunction', {value: recoveryLambda.functionName});
      new cdk.CfnOutput(this, 'RecoverySchedule', {value: recoveryRule.ruleName});
      new cdk.CfnOutput(this, 'RecoveryCheckpointTable', {value: recoveryStateTable.tableName});
    }

    new cdk.CfnOutput(this, 'ApiUrl', {
      value: api.url,
      description: 'The URL of the API Gateway',
    });

    new cdk.CfnOutput(this, 'BucketName', {
      value: storageBucket.bucketName,
      description: 'The name of the S3 bucket',
    });
  }
}
