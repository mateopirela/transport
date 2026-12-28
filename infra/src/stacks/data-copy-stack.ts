import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CfnOutput,
  Duration,
  IgnoreMode,
  RemovalPolicy,
  Stack,
  type StackProps,
  Validations,
} from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import { Platform } from 'aws-cdk-lib/aws-ecr-assets';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import type { Stage, StageConfig } from '../config.js';
import {
  DATABASE_NAME,
  DATABASE_PARAMETERS,
  DATABASE_PORT,
  MASTER_USERNAME,
} from './database-stack.js';
import type { NetworkStack } from './network-stack.js';
import type { StackFactory } from './types.js';

export interface DataCopySettings {
  /** Days a dump stays in the bucket: it holds personal data, so not long. */
  readonly dumpDays: number;
  readonly accessLogDays: number;
  readonly logRetention: logs.RetentionDays;
}

export const DATA_COPY_SETTINGS: Record<Stage, DataCopySettings> = {
  staging: { dumpDays: 3, accessLogDays: 90, logRetention: logs.RetentionDays.ONE_MONTH },
  production: { dumpDays: 3, accessLogDays: 365, logRetention: logs.RetentionDays.ONE_YEAR },
};

/** Where the task reads the dumps (run-restore-task.sh uploads to runs/<id>/). */
export const DUMP_PREFIX = 'runs/';

/** Repository root: the build context of the restore image. */
const REPO_ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..');

export interface DataCopyStackProps extends StackProps {
  readonly config: StageConfig;
  readonly settings: DataCopySettings;
  readonly network: NetworkStack;
}

/**
 * The copy of the data from Supabase to Aurora (AWS11, docs/runbook-corte-
 * aws.md): a private bucket where the workflow leaves a dump made by
 * infra/datacopy/dump-source.sh, and an ECS Fargate task definition that
 * loads it into the database from inside the VPC (infra/datacopy/
 * restore-task.sh). Nothing runs between copies: the task only exists while
 * .github/workflows/aws-rehearsal.yml waits for it.
 *
 * Production users stay on Supabase until the cutover (D60). In production
 * the task refuses to run unless the workflow passes the typed confirmation
 * of a production copy.
 */
export class DataCopyStack extends Stack {
  readonly bucket: s3.Bucket;
  readonly taskDefinition: ecs.FargateTaskDefinition;
  readonly securityGroup: ec2.SecurityGroup;

  constructor(scope: Construct, id: string, props: DataCopyStackProps) {
    super(scope, id, props);
    const { config, settings, network } = props;
    const { vpc } = network;
    const isolated: ec2.SubnetSelection = { subnetType: ec2.SubnetType.PRIVATE_ISOLATED };

    const param = (name: string) => ssm.StringParameter.valueForStringParameter(this, name);
    const databaseHost = param(DATABASE_PARAMETERS.endpoint);
    const databaseSecurityGroupId = param(DATABASE_PARAMETERS.securityGroupId);
    const masterSecret = secretsmanager.Secret.fromSecretCompleteArn(
      this,
      'MasterSecret',
      param(DATABASE_PARAMETERS.secretArn),
    );

    // -----------------------------------------------------------------
    // Bucket of the dumps
    // -----------------------------------------------------------------

    const accessLogs = new s3.Bucket(this, 'AccessLogs', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      minimumTLSVersion: 1.2,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      lifecycleRules: [
        { id: 'expire-access-logs', expiration: Duration.days(settings.accessLogDays) },
      ],
      removalPolicy: RemovalPolicy.RETAIN,
    });
    Validations.of(accessLogs).acknowledge({
      id: 'AwsSolutions-S1',
      reason:
        'This is the access log bucket of the dumps bucket; logging it into itself would loop.',
    });

    this.bucket = new s3.Bucket(this, 'Dumps', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      encryption: s3.BucketEncryption.S3_MANAGED,
      bucketKeyEnabled: true,
      blockedEncryptionTypes: [s3.BlockedEncryptionType.SSE_C],
      enforceSSL: true,
      minimumTLSVersion: 1.2,
      serverAccessLogsBucket: accessLogs,
      serverAccessLogsPrefix: 'dumps/',
      lifecycleRules: [
        {
          // Dumps hold personal data: gone after a few days, copied or not.
          id: 'expire-dumps',
          expiration: Duration.days(settings.dumpDays),
          abortIncompleteMultipartUploadAfter: Duration.days(1),
        },
      ],
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // -----------------------------------------------------------------
    // Restore task
    // -----------------------------------------------------------------

    this.securityGroup = new ec2.SecurityGroup(this, 'RestoreSecurityGroup', {
      vpc,
      description:
        'Data copy restore task: PostgreSQL to the cluster, HTTPS to AWS endpoints and S3',
      // The isolated subnets have no route to the internet; outbound traffic
      // can only reach the VPC endpoints, the S3 gateway and the database.
      allowAllOutbound: true,
    });
    // The database accepts the restore task (its security group is AWS5's).
    new ec2.CfnSecurityGroupIngress(this, 'DatabaseFromRestore', {
      groupId: databaseSecurityGroupId,
      ipProtocol: 'tcp',
      fromPort: DATABASE_PORT,
      toPort: DATABASE_PORT,
      sourceSecurityGroupId: this.securityGroup.securityGroupId,
      description: 'Data copy restore task (AWS11)',
    });

    const cluster = new ecs.Cluster(this, 'RestoreCluster', {
      vpc,
      containerInsightsV2: ecs.ContainerInsights.ENABLED,
    });
    const restoreLogs = new logs.LogGroup(this, 'RestoreLogs', {
      retention: settings.logRetention,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    this.taskDefinition = new ecs.FargateTaskDefinition(this, 'RestoreTask', {
      cpu: 512,
      memoryLimitMiB: 1024,
      runtimePlatform: {
        cpuArchitecture: ecs.CpuArchitecture.X86_64,
        operatingSystemFamily: ecs.OperatingSystemFamily.LINUX,
      },
    });
    this.taskDefinition.addContainer('restore', {
      image: ecs.ContainerImage.fromAsset(REPO_ROOT, {
        file: 'infra/datacopy/restore.Dockerfile',
        platform: Platform.LINUX_AMD64,
        // Only what the image copies is staged and hashed.
        ignoreMode: IgnoreMode.DOCKER,
        exclude: [
          '*',
          '!infra',
          'infra/*',
          '!infra/datacopy',
          'infra/datacopy/*',
          '!infra/datacopy/restore.Dockerfile',
          '!infra/datacopy/restore-task.sh',
          '!infra/datacopy/restore.sql',
          '!infra/datacopy/auth-users.columns',
          '!infra/datacopy/storage-objects.columns',
          '!infra/postgres',
          'infra/postgres/*',
          '!infra/postgres/smoke',
        ],
      }),
      essential: true,
      readonlyRootFilesystem: false,
      logging: ecs.LogDrivers.awsLogs({ logGroup: restoreLogs, streamPrefix: 'restore' }),
      // Connection settings only; the password comes from the secret below.
      environment: {
        PGHOST: databaseHost,
        PGPORT: String(DATABASE_PORT),
        PGDATABASE: DATABASE_NAME,
        PGUSER: MASTER_USERNAME,
        PGSSLMODE: 'verify-full',
        PGSSLROOTCERT: '/etc/ssl/rds/global-bundle.pem',
        STAGE: config.stage,
        COPY_BUCKET: this.bucket.bucketName,
      },
      secrets: {
        PGPASSWORD: ecs.Secret.fromSecretsManager(masterSecret, 'password'),
      },
    });
    // The task reads the dumps and nothing else of the bucket.
    this.bucket.grantRead(this.taskDefinition.taskRole, `${DUMP_PREFIX}*`);

    // -----------------------------------------------------------------
    // What aws-rehearsal.yml needs (run-restore-task.sh)
    // -----------------------------------------------------------------

    new CfnOutput(this, 'DumpBucketName', { value: this.bucket.bucketName });
    new CfnOutput(this, 'RestoreClusterName', { value: cluster.clusterName });
    new CfnOutput(this, 'RestoreTaskDefinitionArn', {
      value: this.taskDefinition.taskDefinitionArn,
    });
    new CfnOutput(this, 'RestoreLogGroupName', { value: restoreLogs.logGroupName });
    new CfnOutput(this, 'RestoreSubnetIds', {
      value: vpc.selectSubnets(isolated).subnetIds.join(','),
    });
    new CfnOutput(this, 'RestoreSecurityGroupId', { value: this.securityGroup.securityGroupId });

    Validations.of(this.taskDefinition).acknowledge(
      {
        id: 'AwsSolutions::AwsSolutions-ECS2',
        reason:
          'The environment holds only connection settings (host, port, database, user, TLS mode and CA path), the stage and the bucket name, none of them secret. The password is injected from Secrets Manager.',
      },
      {
        id: 'AwsSolutions::AwsSolutions-IAM5[Resource::*]',
        reason:
          'CDK grants the execution role ecr:GetAuthorizationToken, which only exists with Resource "*" (the ECR API has no resource for it). Every other action is scoped to the image repository, the log group and the database secret.',
      },
      {
        id: 'AwsSolutions::AwsSolutions-IAM5[Action::s3:GetObject*]',
        reason:
          'grantRead gives GetObject and its variants (GetObjectVersion, GetObjectTagging…), all reads of the dumps prefix only.',
      },
      {
        id: 'AwsSolutions::AwsSolutions-IAM5[Action::s3:GetBucket*]',
        reason: 'grantRead reads the location and settings of this one bucket.',
      },
      {
        id: 'AwsSolutions::AwsSolutions-IAM5[Action::s3:List*]',
        reason: 'grantRead lists this one bucket; aws s3 cp needs it to tell a missing dump.',
      },
      {
        id: `AwsSolutions::AwsSolutions-IAM5[Resource::<${this.getLogicalId(this.bucket.node.defaultChild as s3.CfnBucket)}.Arn>/${DUMP_PREFIX}*]`,
        reason:
          'The dumps prefix: each copy writes runs/<run id>/, which is known only when the workflow runs.',
      },
    );
  }
}

/** AWS11 · Copy of the data from Supabase (rehearsal and cutover). */
export const dataCopyStacks: StackFactory = (scope, { config, env, network }) =>
  new DataCopyStack(scope, 'TransportDataCopy', {
    env,
    config,
    settings: DATA_COPY_SETTINGS[config.stage],
    network,
    terminationProtection: config.stage === 'production',
    description: 'Transport data copy: dumps bucket and the restore task into Aurora (AWS11)',
  });
