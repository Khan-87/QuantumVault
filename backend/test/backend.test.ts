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

    // Users, files, direct shares, folder shares, folder file keys and collaboration state.
    template.resourceCountIs('AWS::DynamoDB::Table', 8);
    template.resourcePropertiesCountIs('AWS::DynamoDB::Table', {
      PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true },
    }, 7);
    for (const table of Object.values(template.findResources('AWS::DynamoDB::Table'))) {
      expect(table).toMatchObject({ DeletionPolicy: 'Retain', UpdateReplacePolicy: 'Retain' });
    }

    // 1 API Gateway REST API
    template.resourceCountIs('AWS::ApiGateway::RestApi', 1);

    // Application Lambda functions, including folder-sharing handlers.
    template.resourceCountIs('AWS::Lambda::Function', 22);
    template.hasResourceProperties('AWS::DynamoDB::Table', {TimeToLiveSpecification: {AttributeName: 'expiresAt', Enabled: true}});
    template.resourceCountIs('Custom::S3AutoDeleteObjects', 0);
    template.hasResourceProperties('AWS::Events::Rule', {ScheduleExpression: 'rate(15 minutes)'});

    // JWT signing secret is generated at deploy time, never hard-coded.
    template.resourceCountIs('AWS::SecretsManager::Secret', 3);
  });
  test('isolated stack uses local origin for browser and preflight requests', () => {
    const app = new cdk.App();
    const template = Template.fromStack(new BackendStack(app, 'Isolated', {frontendOrigin: 'http://127.0.0.1:3001'}));
    template.hasResourceProperties('AWS::S3::Bucket', {CorsConfiguration: {CorsRules: [{AllowedOrigins: ['http://127.0.0.1:3001']}]}});
    template.hasResourceProperties('AWS::Lambda::Function', {Environment: {Variables: {FRONTEND_ORIGIN: 'http://127.0.0.1:3001'}}});
  });

});
