import * as cdk from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { BackendStack } from '../lib/backend-stack';

describe('QuantumVault CDK Backend Stack', () => {
  test('Synthesizes expected cloud infrastructure', () => {
    const app = new cdk.App();
    const stack = new BackendStack(app, 'TestBackendStack');
    const template = Template.fromStack(stack);

    // 1 S3 Bucket for client-side encrypted vault items
    template.resourceCountIs('AWS::S3::Bucket', 1);
    template.hasResource('AWS::S3::Bucket', {
      DeletionPolicy: 'Retain',
      UpdateReplacePolicy: 'Retain',
      Properties: {
        VersioningConfiguration: { Status: 'Enabled' },
        PublicAccessBlockConfiguration: {
          BlockPublicAcls: true,
          BlockPublicPolicy: true,
          IgnorePublicAcls: true,
          RestrictPublicBuckets: true,
        },
      },
    });

    // 2 DynamoDB Tables (Users table and Files table with ownerID-index GSI)
    template.resourceCountIs('AWS::DynamoDB::Table', 2);
    template.resourcePropertiesCountIs('AWS::DynamoDB::Table', {
      PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true },
    }, 2);
    for (const table of Object.values(template.findResources('AWS::DynamoDB::Table'))) {
      expect(table).toMatchObject({ DeletionPolicy: 'Retain', UpdateReplacePolicy: 'Retain' });
    }

    // 1 API Gateway REST API
    template.resourceCountIs('AWS::ApiGateway::RestApi', 1);

    // 8 application Lambda functions (auth + files).
    template.resourceCountIs('AWS::Lambda::Function', 11);
    template.resourceCountIs('Custom::S3AutoDeleteObjects', 0);

    // JWT signing secret is generated at deploy time, never hard-coded.
    template.resourceCountIs('AWS::SecretsManager::Secret', 2);
  });
});
