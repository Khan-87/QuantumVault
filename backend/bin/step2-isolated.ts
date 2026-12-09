#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import {BackendStack} from '../lib/backend-stack';
// A different stack name ensures this entry point cannot update QuantumVaultFresh.
const account = process.env.CDK_DEFAULT_ACCOUNT;
const region = process.env.CDK_DEFAULT_REGION || 'us-east-1';
if (!account || account !== process.env.QV_TEST_ACCOUNT || region !== 'us-east-1') {
  throw new Error('Set QV_TEST_ACCOUNT to the CDK account and deploy in us-east-1.');
}
new BackendStack(new cdk.App(), 'QuantumVaultStep2Isolated', {
  env: {account, region}, frontendOrigin: 'http://127.0.0.1:3001',
});
