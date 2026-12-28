import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { resolveStageConfig, type Stage } from '../config.js';
import { testApp, validationViolations } from '../test-utils.js';
import {
  STORAGE_PARAMETERS,
  STORAGE_SETTINGS,
  StorageStack,
  storageStacks,
} from './storage-stack.js';

function build(stage: Stage) {
  const app = testApp();
  const { stacks } = buildApp(app, resolveStageConfig(stage), { storageStacks });
  const stack = stacks.find((s) => s instanceof StorageStack);
  if (!(stack instanceof StorageStack)) throw new Error('no storage stack');
  return { app, stack, template: Template.fromStack(stack) };
}

interface Resource {
  Properties: Record<string, unknown>;
}
interface Statement {
  Sid?: string;
  Effect: string;
  Action: string | string[];
  Resource: unknown;
  Condition?: Record<string, unknown>;
  Principal?: unknown;
}

const filesBucket = (template: Template): Resource => {
  const buckets = Object.values(template.findResources('AWS::S3::Bucket')) as Resource[];
  const files = buckets.find((b) => b.Properties.VersioningConfiguration !== undefined);
  if (!files) throw new Error('no files bucket');
  return files;
};

describe('StorageStack', () => {
  const staging = build('staging');
  const production = build('production');

  it('synthesizes with no cdk-nag findings in both stages', () => {
    for (const { app } of [staging, production]) {
      app.synth();
      expect(validationViolations(app)).toEqual([]);
    }
  });

  it('keeps every bucket private, encrypted and TLS only', () => {
    for (const { template } of [staging, production]) {
      template.resourceCountIs('AWS::S3::Bucket', 2);
      for (const bucket of Object.values(template.findResources('AWS::S3::Bucket')) as Resource[]) {
        expect(bucket.Properties.PublicAccessBlockConfiguration).toEqual({
          BlockPublicAcls: true,
          BlockPublicPolicy: true,
          IgnorePublicAcls: true,
          RestrictPublicBuckets: true,
        });
        expect(bucket.Properties.OwnershipControls).toEqual({
          Rules: [{ ObjectOwnership: 'BucketOwnerEnforced' }],
        });
        expect(JSON.stringify(bucket.Properties.BucketEncryption)).toContain(
          '"SSEAlgorithm":"AES256"',
        );
      }
      for (const policy of Object.values(
        template.findResources('AWS::S3::BucketPolicy'),
      ) as Resource[]) {
        const statements = (policy.Properties.PolicyDocument as { Statement: Statement[] })
          .Statement;
        expect(statements).toContainEqual(
          expect.objectContaining({
            Effect: 'Deny',
            Action: 's3:*',
            Condition: { Bool: { 'aws:SecureTransport': 'false' } },
          }),
        );
        // Nothing in any bucket policy allows an anonymous principal.
        for (const statement of statements.filter((s) => s.Effect === 'Allow')) {
          expect(statement.Principal).not.toBe('*');
          expect(statement.Principal).not.toEqual({ AWS: '*' });
        }
      }
    }
  });

  it('versions the files, blocks SSE-C, logs access and is never deleted with the stack', () => {
    for (const { template } of [staging, production]) {
      const files = filesBucket(template);
      expect(files.Properties.VersioningConfiguration).toEqual({ Status: 'Enabled' });
      expect(files.Properties.LoggingConfiguration).toBeDefined();
      expect(JSON.stringify(files.Properties.BucketEncryption)).toContain(
        '"BucketKeyEnabled":true',
      );
      expect(JSON.stringify(files.Properties.BucketEncryption)).toContain('SSE-C');
      template.hasResource('AWS::S3::Bucket', {
        DeletionPolicy: 'Retain',
        UpdateReplacePolicy: 'Retain',
      });
      for (const bucket of Object.values(template.findResources('AWS::S3::Bucket'))) {
        expect((bucket as { DeletionPolicy?: string }).DeletionPolicy).toBe('Retain');
      }
    }
  });

  it('allows browser uploads only from the web origins of each stage', () => {
    for (const [stage, { template }] of [
      ['staging', staging],
      ['production', production],
    ] as const) {
      const origins = [...STORAGE_SETTINGS[stage].webOrigins];
      expect(origins).not.toContain('*');
      for (const origin of origins) expect(origin).not.toContain('*');
      expect(filesBucket(template).Properties.CorsConfiguration).toEqual({
        CorsRules: [
          {
            AllowedMethods: ['PUT'],
            AllowedOrigins: origins,
            AllowedHeaders: ['content-type', 'if-none-match', 'x-amz-tagging'],
            MaxAge: 3600,
          },
        ],
      });
      template.hasResourceProperties('AWS::Lambda::Url', {
        AuthType: 'NONE',
        Cors: {
          AllowOrigins: origins,
          AllowMethods: ['POST'],
          AllowHeaders: ['authorization', 'content-type'],
        },
      });
    }
    expect(STORAGE_SETTINGS.production.webOrigins.every((o) => o.startsWith('https://'))).toBe(
      true,
    );
  });

  it('deletes uploads never confirmed, and only those (AWS14)', () => {
    for (const { template } of [staging, production]) {
      const rules = (
        filesBucket(template).Properties.LifecycleConfiguration as {
          Rules: Record<string, unknown>[];
        }
      ).Rules;
      expect(rules).toContainEqual({
        Id: 'unconfirmed-uploads',
        Status: 'Enabled',
        TagFilters: [{ Key: 'transport-upload', Value: 'pending' }],
        ExpirationInDays: 1,
        NoncurrentVersionExpiration: { NoncurrentDays: 1 },
      });
      // The rule of old versions keeps no tag filter and no expiration of
      // current versions: a confirmed file is never expired.
      const others = rules.filter((rule) => rule.Id !== 'unconfirmed-uploads');
      for (const rule of others) {
        expect(rule.ExpirationInDays).toBeUndefined();
        expect(rule.TagFilters).toBeUndefined();
      }
    }
  });

  it('starts the signer on PostgREST on AWS in staging and on a placeholder in production', () => {
    staging.template.hasResourceProperties('AWS::SecretsManager::Secret', {
      GenerateSecretString: Match.objectLike({
        SecretStringTemplate: JSON.stringify({ dataBackend: 'aws' }),
      }),
    });
    production.template.hasResourceProperties('AWS::SecretsManager::Secret', {
      GenerateSecretString: Match.objectLike({ GenerateStringKey: 'serviceRoleKey' }),
    });
    expect(JSON.stringify(production.template.toJSON())).not.toContain('{\\"dataBackend');
  });

  it('gives the signer only put and get in the five folders, and never an overwrite', () => {
    const { template } = staging;
    const policy = Object.values(template.findResources('AWS::IAM::Policy'))[0] as Resource;
    const statements = (policy.Properties.PolicyDocument as { Statement: Statement[] }).Statement;
    const s3Allows = statements.filter(
      (s) => s.Effect === 'Allow' && [s.Action].flat().some((a) => a.startsWith('s3:')),
    );
    expect(s3Allows).toHaveLength(1);
    expect([s3Allows[0]?.Action].flat().sort()).toEqual([
      's3:DeleteObjectTagging',
      's3:GetObject',
      's3:PutObject',
      's3:PutObjectTagging',
    ]);
    const folders = JSON.stringify(s3Allows[0]?.Resource);
    for (const folder of [
      '/chat/*',
      '/documents/*',
      '/evidence/*',
      '/invoices/*',
      '/trip-documents/*',
    ]) {
      expect(folders).toContain(folder);
    }
    expect(statements).toContainEqual(
      expect.objectContaining({
        Sid: 'NeverOverwrite',
        Effect: 'Deny',
        Action: 's3:PutObject',
        Condition: { Null: { 's3:if-none-match': 'true' } },
      }),
    );
    // AWS14: every upload it signs carries the pending tag.
    expect(statements).toContainEqual(
      expect.objectContaining({
        Sid: 'UploadsArePending',
        Effect: 'Deny',
        Action: 's3:PutObject',
        Condition: { StringNotEquals: { 's3:RequestObjectTag/transport-upload': 'pending' } },
      }),
    );
    // Nothing else of S3, no wildcard actions, no Resource "*".
    for (const statement of statements) {
      for (const action of [statement.Action].flat()) expect(action).not.toMatch(/\*/u);
      expect(statement.Resource).not.toBe('*');
    }
    template.resourceCountIs('AWS::IAM::ManagedPolicy', 0);
    template.hasResourceProperties('AWS::IAM::Role', { ManagedPolicyArns: Match.absent() });
  });

  it('runs the signer on the latest Node.js with its secret and bucket, and no key in the template', () => {
    const { template } = staging;
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs26.x',
      Architectures: ['arm64'],
      Timeout: 10,
      Environment: {
        Variables: Match.objectLike({
          FILES_BUCKET: Match.anyValue(),
          DATA_API_SECRET_ARN: Match.anyValue(),
          // AWS15: requests without the CloudFront origin secret get 403.
          ORIGIN_SECRET_ARN: { Ref: Match.stringLikeRegexp('^SignerOriginSecret') },
        }),
      },
    });
    const env = JSON.stringify(template.findResources('AWS::Lambda::Function'));
    expect(env).not.toMatch(/serviceRoleKey|anonKey|eyJ/u);
    template.hasResourceProperties('AWS::SecretsManager::Secret', {
      GenerateSecretString: Match.objectLike({ GenerateStringKey: 'unused' }),
    });
    template.hasResourceProperties('AWS::SecretsManager::Secret', {
      GenerateSecretString: Match.objectLike({ GenerateStringKey: 'EDGE_ORIGIN_SECRET' }),
    });
    // Only the function URL may invoke the function without IAM.
    template.hasResourceProperties('AWS::Lambda::Permission', {
      Action: 'lambda:InvokeFunction',
      Principal: '*',
      InvokedViaFunctionUrl: true,
    });
  });

  it('lets confirm sign service tokens for PostgREST on AWS, and nothing more of KMS (AWS13)', () => {
    const { template } = staging;
    const policy = Object.values(template.findResources('AWS::IAM::Policy'))[0] as Resource;
    const statements = (policy.Properties.PolicyDocument as { Statement: Statement[] }).Statement;
    const kms = statements.filter((s) => [s.Action].flat().some((a) => a.startsWith('kms:')));
    expect(kms).toEqual([
      expect.objectContaining({
        Sid: 'SignServiceTokens',
        Effect: 'Allow',
        Action: 'kms:Sign',
        Condition: { StringEquals: { 'kms:SigningAlgorithm': 'RSASSA_PKCS1_V1_5_SHA_256' } },
      }),
    ]);
    template.hasResourceProperties('AWS::IAM::Role', {
      Tags: Match.arrayWith([{ Key: 'transport-service-token', Value: 'sign' }]),
    });
    template.hasResourceProperties('AWS::Lambda::Function', {
      Environment: {
        Variables: Match.objectLike({
          DATA_URL_PARAMETER: '/transport/api/url',
          SERVICE_TOKEN_KEY_ARN: {
            Ref: Match.stringLikeRegexp('^SsmParameterValue.*servicetoken.*signing'),
          },
        }),
      },
    });
  });

  it('publishes the bucket, the signer URL and the secret in SSM', () => {
    for (const name of Object.values(STORAGE_PARAMETERS)) {
      staging.template.hasResourceProperties('AWS::SSM::Parameter', { Name: name });
    }
  });

  it('protects production from deletion', () => {
    expect(production.stack.terminationProtection).toBe(true);
    expect(staging.stack.terminationProtection).toBe(false);
    production.template.hasResource('AWS::SecretsManager::Secret', { DeletionPolicy: 'Retain' });
  });
});
