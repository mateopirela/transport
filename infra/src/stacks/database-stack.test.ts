import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { resolveStageConfig, type Stage } from '../config.js';
import { testApp } from '../test-utils.js';
import {
  DATABASE_PARAMETERS,
  DATABASE_PORT,
  DatabaseStack,
  databaseStacks,
} from './database-stack.js';

function build(stage: Stage) {
  const app = testApp();
  const { stacks } = buildApp(app, resolveStageConfig(stage), { databaseStacks });
  const stack = stacks.find((s) => s instanceof DatabaseStack);
  if (!(stack instanceof DatabaseStack)) throw new Error('no database stack');
  return { app, stack, template: Template.fromStack(stack) };
}

interface Resource {
  Properties: Record<string, unknown>;
}
const only = (template: Template, type: string): Resource => {
  const found = Object.values(template.findResources(type)) as Resource[];
  expect(found).toHaveLength(1);
  return found[0] as Resource;
};

describe('DatabaseStack', () => {
  const staging = build('staging');
  const production = build('production');

  it('creates an encrypted Aurora PostgreSQL 17 cluster that is never public', () => {
    for (const { template } of [staging, production]) {
      template.hasResourceProperties('AWS::RDS::DBCluster', {
        Engine: 'aurora-postgresql',
        EngineVersion: Match.stringLikeRegexp('^17\\.'),
        StorageEncrypted: true,
        DeletionProtection: true,
        EnableIAMDatabaseAuthentication: true,
        // RDS generates and rotates the password in Secrets Manager: it is
        // never in the template, the repository or a variable.
        ManageMasterUserPassword: true,
        MasterUsername: 'postgres',
        DatabaseName: 'postgres',
        Port: DATABASE_PORT,
        EnableCloudwatchLogsExports: ['postgresql'],
      });
      const cluster = only(template, 'AWS::RDS::DBCluster');
      expect(cluster.Properties).not.toHaveProperty('MasterUserPassword');
      for (const instance of Object.values(template.findResources('AWS::RDS::DBInstance'))) {
        expect((instance as Resource).Properties.PubliclyAccessible).toBe(false);
        expect((instance as Resource).Properties.DBInstanceClass).toBe('db.serverless');
      }
      // Only the generated password of authenticator (AWS8): RDS keeps the
      // master secret itself.
      template.resourceCountIs('AWS::SecretsManager::Secret', 1);
      template.hasResourceProperties('AWS::SecretsManager::Secret', {
        GenerateSecretString: Match.objectLike({
          SecretStringTemplate: JSON.stringify({ username: 'authenticator' }),
          GenerateStringKey: 'password',
          ExcludePunctuation: true,
        }),
      });
    }
  });

  it('places the database in the isolated subnets only', () => {
    const subnetGroup = only(staging.template, 'AWS::RDS::DBSubnetGroup');
    const subnets = subnetGroup.Properties.SubnetIds as unknown[];
    expect(subnets).toHaveLength(2);
    for (const subnet of subnets) expect(JSON.stringify(subnet)).toMatch(/Vpcisolated/);
  });

  it('scales to zero in staging and keeps a reader in production', () => {
    expect(only(staging.template, 'AWS::RDS::DBCluster').Properties).toMatchObject({
      ServerlessV2ScalingConfiguration: {
        MinCapacity: 0,
        MaxCapacity: 2,
        SecondsUntilAutoPause: 600,
      },
      BackupRetentionPeriod: 7,
    });
    staging.template.resourceCountIs('AWS::RDS::DBInstance', 1);

    const prod = only(production.template, 'AWS::RDS::DBCluster').Properties;
    expect(prod.ServerlessV2ScalingConfiguration).toEqual({ MinCapacity: 0.5, MaxCapacity: 8 });
    expect(prod.BackupRetentionPeriod).toBe(30);
    production.template.resourceCountIs('AWS::RDS::DBInstance', 2);
    production.template.hasResource('AWS::RDS::DBCluster', { DeletionPolicy: 'Retain' });
    staging.template.hasResource('AWS::RDS::DBCluster', { DeletionPolicy: 'Snapshot' });
  });

  it('preloads pg_cron, requires TLS and never logs statement text', () => {
    staging.template.hasResourceProperties('AWS::RDS::DBClusterParameterGroup', {
      Family: 'aurora-postgresql17',
      Parameters: Match.objectLike({
        shared_preload_libraries: Match.stringLikeRegexp('(^|,)pg_cron(,|$)'),
        'cron.database_name': 'postgres',
        'rds.force_ssl': '1',
        log_statement: 'none',
        log_min_error_statement: 'panic',
      }),
    });
  });

  it('admits PostgreSQL only from the migration task, and sends only HTTPS inside the VPC', () => {
    const groups = staging.template.findResources('AWS::EC2::SecurityGroup', {
      Properties: { GroupDescription: Match.stringLikeRegexp('^Aurora PostgreSQL') },
    });
    const [dbGroupId, dbGroup] = Object.entries(groups)[0] as [string, Resource];
    expect(dbGroup.Properties.SecurityGroupIngress).toBeUndefined();
    // The only way out: HTTPS to the VPC endpoints, for aws_lambda (AWS9).
    expect(dbGroup.Properties.SecurityGroupEgress).toBeUndefined();
    const egress = Object.values(
      staging.template.findResources('AWS::EC2::SecurityGroupEgress'),
    ) as Resource[];
    expect(egress).toHaveLength(1);
    expect(egress[0]?.Properties).toMatchObject({
      GroupId: { 'Fn::GetAtt': [dbGroupId, 'GroupId'] },
      IpProtocol: 'tcp',
      FromPort: 443,
      ToPort: 443,
      DestinationSecurityGroupId: {
        'Fn::ImportValue': expect.stringMatching(/EndpointSecurityGroup/),
      },
    });

    const ingress = Object.values(
      staging.template.findResources('AWS::EC2::SecurityGroupIngress'),
    ) as Resource[];
    expect(ingress).toHaveLength(1);
    expect(ingress[0]?.Properties).toMatchObject({
      GroupId: { 'Fn::GetAtt': [dbGroupId, 'GroupId'] },
      IpProtocol: 'tcp',
      FromPort: DATABASE_PORT,
      ToPort: DATABASE_PORT,
      SourceSecurityGroupId: {
        'Fn::GetAtt': [expect.stringMatching(/^MigrationSecurityGroup/), 'GroupId'],
      },
    });
    expect(JSON.stringify(ingress)).not.toMatch(/CidrIp/);
  });

  it('runs the migrations with the password from Secrets Manager and TLS verified', () => {
    const task = only(staging.template, 'AWS::ECS::TaskDefinition').Properties;
    expect(task).toMatchObject({ RequiresCompatibilities: ['FARGATE'], NetworkMode: 'awsvpc' });
    const containers = task.ContainerDefinitions as {
      Environment: { Name: string; Value: unknown }[];
      Secrets: { Name: string; ValueFrom: unknown }[];
      LogConfiguration: { LogDriver: string };
    }[];
    expect(containers).toHaveLength(1);
    const container = containers[0];
    if (!container) throw new Error('no container');
    const env = Object.fromEntries(container.Environment.map((e) => [e.Name, e.Value]));
    expect(env).toMatchObject({
      PGDATABASE: 'postgres',
      PGUSER: 'postgres',
      PGSSLMODE: 'verify-full',
      PGSSLROOTCERT: '/etc/ssl/rds/global-bundle.pem',
      STAGE: 'staging',
    });
    expect(Object.keys(env).sort()).toEqual(
      [
        'PGDATABASE',
        'PGHOST',
        'PGPORT',
        'PGSSLMODE',
        'PGSSLROOTCERT',
        'PGUSER',
        'REALTIME_PUBLISHER_ARN',
        'STAGE',
      ].sort(),
    );
    expect(JSON.stringify(env.REALTIME_PUBLISHER_ARN)).toContain(
      ':function:transport-staging-db-realtime-publisher',
    );
    const prodTask = only(production.template, 'AWS::ECS::TaskDefinition').Properties;
    const prodEnv = (prodTask.ContainerDefinitions as typeof containers)[0]?.Environment ?? [];
    expect(prodEnv).toContainEqual({ Name: 'STAGE', Value: 'production' });
    expect(container.Secrets).toEqual([
      {
        Name: 'PGPASSWORD',
        ValueFrom: {
          'Fn::Join': [
            '',
            [
              { 'Fn::GetAtt': [expect.stringMatching(/^Cluster/), 'MasterUserSecret.SecretArn'] },
              ':password::',
            ],
          ],
        },
      },
      {
        Name: 'AUTHENTICATOR_PASSWORD',
        ValueFrom: {
          'Fn::Join': ['', [{ Ref: expect.stringMatching(/^AuthenticatorSecret/) }, ':password::']],
        },
      },
    ]);
    expect(container.LogConfiguration.LogDriver).toBe('awslogs');
  });

  it('lets the migration task read only its own secrets, image and log group', () => {
    const policies = (
      Object.values(staging.template.findResources('AWS::IAM::Policy')) as Resource[]
    )
      .map(
        (p) =>
          p.Properties.PolicyDocument as {
            Statement: { Action: string | string[]; Resource: unknown }[];
          },
      )
      .filter((doc) => !JSON.stringify(doc).includes('lambda:InvokeFunction'));
    expect(policies).toHaveLength(1);
    const policy = policies[0] as (typeof policies)[number];
    for (const statement of policy.Statement) {
      const actions = ([] as string[]).concat(statement.Action);
      if (statement.Resource === '*') expect(actions).toEqual(['ecr:GetAuthorizationToken']);
      for (const action of actions) expect(action).not.toMatch(/\*/);
    }
    const secretResources = policy.Statement.filter((s) =>
      ([] as string[]).concat(s.Action).includes('secretsmanager:GetSecretValue'),
    ).flatMap((s) => ([] as unknown[]).concat(s.Resource));
    expect(secretResources).toEqual([
      { 'Fn::GetAtt': [expect.stringMatching(/^Cluster/), 'MasterUserSecret.SecretArn'] },
      { Ref: expect.stringMatching(/^AuthenticatorSecret/) },
    ]);
  });

  it('lets Aurora invoke only the cron and database functions with aws_lambda (AWS9, AWS10)', () => {
    for (const [stage, { template }] of [
      ['staging', staging],
      ['production', production],
    ] as const) {
      const cluster = only(template, 'AWS::RDS::DBCluster');
      expect(cluster.Properties.AssociatedRoles).toEqual([
        {
          FeatureName: 'Lambda',
          RoleArn: { 'Fn::GetAtt': [expect.stringMatching(/^LambdaInvokeRole/), 'Arn'] },
        },
      ]);
      const lambdaPolicies = (
        Object.values(template.findResources('AWS::IAM::Policy')) as Resource[]
      )
        .map(
          (p) =>
            p.Properties.PolicyDocument as { Statement: { Action: unknown; Resource: unknown }[] },
        )
        .filter((doc) => JSON.stringify(doc).includes('lambda:InvokeFunction'));
      expect(lambdaPolicies).toHaveLength(1);
      const statements = lambdaPolicies[0]?.Statement ?? [];
      expect(statements).toHaveLength(2);
      for (const statement of statements) expect(statement.Action).toBe('lambda:InvokeFunction');
      expect(JSON.stringify(statements[0]?.Resource)).toContain(':function:transport-cron-*');
      expect(JSON.stringify(statements[1]?.Resource)).toContain(
        `:function:transport-${stage}-db-*`,
      );
      const roles = Object.values(
        template.findResources('AWS::IAM::Role', {
          Properties: { Description: Match.stringLikeRegexp('aws_lambda') },
        }),
      ) as Resource[];
      expect(roles).toHaveLength(1);
      const trust = JSON.stringify(roles[0]?.Properties.AssumeRolePolicyDocument);
      expect(trust).toContain('rds.amazonaws.com');
      expect(trust).toContain('aws:SourceAccount');
    }
  });

  it('builds the migration image from the schema files only', () => {
    staging.app.synth();
    const assets = readdirSync(staging.app.outdir).filter((d) => d.startsWith('asset.'));
    const image = assets
      .map((d) => join(staging.app.outdir, d))
      .find((d) => existsSync(join(d, 'infra/postgres/migrator.Dockerfile')));
    expect(image).toBeDefined();
    const dir = image as string;
    expect(readdirSync(dir).sort()).toEqual(['infra', 'supabase']);
    expect(readdirSync(join(dir, 'infra'))).toEqual(['postgres']);
    expect(readdirSync(join(dir, 'supabase'))).toEqual(['migrations']);
    expect(readdirSync(join(dir, 'infra/postgres')).sort()).toEqual(
      [
        'compat',
        'migrate-task.sh',
        'migrate.sh',
        'migrator.Dockerfile',
        'rewrites',
        'smoke',
      ].sort(),
    );
    const migrations = readdirSync(join(dir, 'supabase/migrations'));
    expect(migrations.length).toBe(readdirSync(join(REPO_ROOT, 'supabase/migrations')).length);
    expect(readFileSync(join(dir, 'infra/postgres/migrate.sh'), 'utf8')).toContain(
      'supabase_migrations.schema_migrations',
    );
  });

  it('publishes where the database is for later blocks and the deploy workflow', () => {
    for (const name of Object.values(DATABASE_PARAMETERS)) {
      staging.template.hasResourceProperties('AWS::SSM::Parameter', { Name: name, Type: 'String' });
    }
    for (const output of [
      'MigrationClusterName',
      'MigrationTaskDefinitionArn',
      'MigrationLogGroupName',
      'MigrationSubnetIds',
      'MigrationSecurityGroupId',
    ]) {
      staging.template.hasOutput(output, {});
    }
  });

  it('protects the production stack from deletion', () => {
    expect(production.stack.terminationProtection).toBe(true);
    expect(staging.stack.terminationProtection).toBe(false);
  });
});

const REPO_ROOT = join(import.meta.dirname, '..', '..', '..');
