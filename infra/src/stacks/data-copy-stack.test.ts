import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { resolveStageConfig, type Stage } from '../config.js';
import { testApp, validationViolations } from '../test-utils.js';
import { DATA_COPY_SETTINGS, DataCopyStack, dataCopyStacks } from './data-copy-stack.js';
import { DATABASE_PARAMETERS } from './database-stack.js';

function build(stage: Stage) {
  const app = testApp();
  const { stacks } = buildApp(app, resolveStageConfig(stage), { dataCopyStacks });
  const stack = stacks.find((s) => s instanceof DataCopyStack);
  if (!(stack instanceof DataCopyStack)) throw new Error('no data copy stack');
  return { app, stack, template: Template.fromStack(stack) };
}

interface Resource {
  Properties: Record<string, unknown>;
}
interface Statement {
  Effect: string;
  Action: string | string[];
  Resource: unknown;
  Condition?: Record<string, unknown>;
}

const actions = (s: Statement) => (Array.isArray(s.Action) ? s.Action : [s.Action]);

describe('DataCopyStack', () => {
  const staging = build('staging');
  const production = build('production');

  it('synthesizes with no cdk-nag findings in both stages', () => {
    for (const { app } of [staging, production]) {
      app.synth();
      expect(validationViolations(app)).toEqual([]);
    }
  });

  it('keeps the dumps private, encrypted, TLS only and short-lived', () => {
    for (const [stage, { template }] of [
      ['staging', staging],
      ['production', production],
    ] as const) {
      template.resourceCountIs('AWS::S3::Bucket', 2);
      for (const bucket of Object.values(template.findResources('AWS::S3::Bucket')) as Resource[]) {
        expect(bucket.Properties.PublicAccessBlockConfiguration).toEqual({
          BlockPublicAcls: true,
          BlockPublicPolicy: true,
          IgnorePublicAcls: true,
          RestrictPublicBuckets: true,
        });
        expect(JSON.stringify(bucket.Properties.BucketEncryption)).toContain('AES256');
      }
      template.hasResourceProperties('AWS::S3::Bucket', {
        LoggingConfiguration: Match.objectLike({ LogFilePrefix: 'dumps/' }),
        LifecycleConfiguration: {
          Rules: Match.arrayWith([
            Match.objectLike({
              Id: 'expire-dumps',
              ExpirationInDays: DATA_COPY_SETTINGS[stage].dumpDays,
              Status: 'Enabled',
            }),
          ]),
        },
      });
      // TLS only: the bucket policies deny aws:SecureTransport = false.
      const policies = template.findResources('AWS::S3::BucketPolicy');
      for (const policy of Object.values(policies) as Resource[]) {
        const statements = (policy.Properties.PolicyDocument as { Statement: Statement[] })
          .Statement;
        expect(
          statements.some(
            (s) =>
              s.Effect === 'Deny' &&
              JSON.stringify(s.Condition ?? {}).includes('"aws:SecureTransport":"false"'),
          ),
        ).toBe(true);
      }
    }
  });

  it('lets the task read only the dumps prefix, and write nothing to S3', () => {
    const policies = Object.values(
      staging.template.findResources('AWS::IAM::Policy'),
    ) as Resource[];
    const statements = policies.flatMap(
      (p) => (p.Properties.PolicyDocument as { Statement: Statement[] }).Statement,
    );
    const s3 = statements.filter((s) => actions(s).some((a) => a.startsWith('s3:')));
    expect(s3.length).toBeGreaterThan(0);
    for (const statement of s3) {
      for (const action of actions(statement)) {
        expect(action).toMatch(/^s3:(Get|List)/u);
      }
    }
    const objectResources = JSON.stringify(s3.map((s) => s.Resource));
    expect(objectResources).toContain('/runs/*');
    expect(objectResources).not.toMatch(/Arn"\]\},"\/\*"/u);
    // Nothing else of the account: no "*" outside ecr:GetAuthorizationToken.
    for (const statement of statements) {
      if (statement.Resource === '*') {
        expect(actions(statement)).toEqual(['ecr:GetAuthorizationToken']);
      }
    }
  });

  it('connects to the database with verified TLS and the password from Secrets Manager', () => {
    staging.template.hasResourceProperties('AWS::ECS::TaskDefinition', {
      ContainerDefinitions: [
        Match.objectLike({
          Name: 'restore',
          Environment: Match.arrayWith([
            { Name: 'PGUSER', Value: 'postgres' },
            { Name: 'PGSSLMODE', Value: 'verify-full' },
            { Name: 'STAGE', Value: 'staging' },
          ]),
          Secrets: [Match.objectLike({ Name: 'PGPASSWORD' })],
        }),
      ],
    });
    const task = Object.values(
      staging.template.findResources('AWS::ECS::TaskDefinition'),
    )[0] as Resource;
    const env = JSON.stringify(
      (task.Properties.ContainerDefinitions as { Environment: unknown }[])[0]?.Environment,
    );
    expect(env).not.toMatch(/PASSWORD|SECRET|TOKEN/u);
    production.template.hasResourceProperties('AWS::ECS::TaskDefinition', {
      ContainerDefinitions: [
        Match.objectLike({
          Environment: Match.arrayWith([{ Name: 'STAGE', Value: 'production' }]),
        }),
      ],
    });
  });

  it('reaches the database only on its port, through the SSM security group of AWS5', () => {
    staging.template.hasResourceProperties('AWS::EC2::SecurityGroupIngress', {
      IpProtocol: 'tcp',
      FromPort: 5432,
      ToPort: 5432,
      GroupId: { Ref: Match.stringLikeRegexp('SsmParameterValue') },
    });
    const parameters = JSON.stringify(staging.template.findParameters('*'));
    expect(parameters).toContain(DATABASE_PARAMETERS.securityGroupId);
    expect(parameters).toContain(DATABASE_PARAMETERS.secretArn);
    // No public IP and no inbound rule on the task's own security group.
    staging.template.hasResourceProperties('AWS::EC2::SecurityGroup', {
      GroupDescription: Match.stringLikeRegexp('restore task'),
      SecurityGroupIngress: Match.absent(),
    });
  });

  it('protects the production stack and keeps the buckets when a stack goes away', () => {
    expect(production.stack.terminationProtection).toBe(true);
    for (const { template } of [staging, production]) {
      for (const bucket of Object.values(template.findResources('AWS::S3::Bucket')) as {
        DeletionPolicy?: string;
      }[]) {
        expect(bucket.DeletionPolicy).toBe('Retain');
      }
    }
  });

  it('exports what run-restore-task.sh reads', () => {
    for (const name of [
      'DumpBucketName',
      'RestoreClusterName',
      'RestoreTaskDefinitionArn',
      'RestoreLogGroupName',
      'RestoreSubnetIds',
      'RestoreSecurityGroupId',
    ]) {
      staging.template.hasOutput(name, {});
    }
  });
});
