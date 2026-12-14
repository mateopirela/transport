import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Aws,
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
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import type { Stage, StageConfig } from '../config.js';
import { cronFunctionArnPattern } from './functions-stack.js';
import type { NetworkStack } from './network-stack.js';
import type { StackFactory } from './types.js';

/**
 * Aurora PostgreSQL 17, the same major version as Supabase today
 * (supabase/config.toml). 17.9 is the newest 17.x in aws-cdk-lib 2.279 and
 * ships PostGIS 3.5, pg_cron and aws_lambda (Aurora extension list, checked
 * 2026-12-13).
 */
export const ENGINE_VERSION = rds.AuroraPostgresEngineVersion.VER_17_9;

/**
 * The master user. The migrations need a role named `postgres`
 * (infra/postgres/compat/06_default_privileges.sql), and so does the default
 * database, `postgres`, where pg_cron runs its jobs (cron.database_name).
 */
export const MASTER_USERNAME = 'postgres';
export const DATABASE_NAME = 'postgres';
export const DATABASE_PORT = 5432;

/** SSM parameters where later blocks (AWS6–AWS9) find the database. */
export const DATABASE_PARAMETERS = {
  endpoint: '/transport/database/endpoint',
  port: '/transport/database/port',
  secretArn: '/transport/database/master-secret-arn',
  securityGroupId: '/transport/database/security-group-id',
  clusterArn: '/transport/database/cluster-arn',
  /** Secret with the password of the role authenticator (AWS8, PostgREST). */
  authenticatorSecretArn: '/transport/database/authenticator-secret-arn',
} as const;

/**
 * Lambda functions that Postgres invokes with aws_lambda (AWS10, and AWS9's
 * functions later) are named `transport-<stage>-db-<name>`: the cluster's
 * Lambda role may invoke those and nothing else.
 */
export const DATABASE_LAMBDA_PREFIX = (stage: Stage) => `transport-${stage}-db-`;
export const databaseLambdaName = (stage: Stage, name: string) =>
  `${DATABASE_LAMBDA_PREFIX(stage)}${name}`;
export const databaseFunctionArnPattern = (stage: Stage) =>
  `arn:${Aws.PARTITION}:lambda:${Aws.REGION}:${Aws.ACCOUNT_ID}:function:${DATABASE_LAMBDA_PREFIX(stage)}*`;

/** The publisher of the realtime signals (realtime-stack.ts, AWS10). */
export const REALTIME_PUBLISHER = 'realtime-publisher';

/** The login of PostgREST (infra/postgres/compat/00_roles.sql, AWS8). */
export const AUTHENTICATOR_USERNAME = 'authenticator';

export interface DatabaseSettings {
  /** Aurora Serverless v2 capacity range, in ACUs. 0 lets the writer pause. */
  readonly minCapacity: number;
  readonly maxCapacity: number;
  /** Idle time before a paused-capable writer pauses (minCapacity 0 only). */
  readonly autoPause?: Duration;
  /** Serverless v2 readers in another AZ (failover target). */
  readonly readers: number;
  readonly backupRetention: Duration;
  readonly logRetention: logs.RetentionDays;
  readonly removalPolicy: RemovalPolicy;
}

/**
 * Staging is as cheap as Aurora gets: one writer that scales to zero after
 * ten idle minutes and up to 2 ACUs. Production keeps a minimum of 0.5 ACU
 * and a reader in the second AZ, so a failure of the writer fails over.
 * Cost estimate and the RDS comparison: infra/postgres/README.md.
 */
export const DATABASE_SETTINGS: Record<Stage, DatabaseSettings> = {
  staging: {
    minCapacity: 0,
    maxCapacity: 2,
    autoPause: Duration.minutes(10),
    readers: 0,
    backupRetention: Duration.days(7),
    logRetention: logs.RetentionDays.ONE_MONTH,
    removalPolicy: RemovalPolicy.SNAPSHOT,
  },
  production: {
    minCapacity: 0.5,
    maxCapacity: 8,
    readers: 1,
    backupRetention: Duration.days(30),
    logRetention: logs.RetentionDays.ONE_YEAR,
    removalPolicy: RemovalPolicy.RETAIN,
  },
};

/** Repository root: the build context of the migration image. */
const REPO_ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..');

export interface DatabaseStackProps extends StackProps {
  readonly config: StageConfig;
  readonly network: NetworkStack;
}

/**
 * The platform's PostgreSQL on AWS (AWS5, docs/plan-aws.md §3 and §3.1):
 *
 *   - an Aurora PostgreSQL Serverless v2 cluster in the isolated subnets,
 *     encrypted, with TLS required, IAM authentication available and the
 *     master password generated and rotated by RDS in Secrets Manager;
 *   - a cluster parameter group that preloads pg_cron (the migrations
 *     schedule seven jobs) and pg_stat_statements;
 *   - the migration task: an ECS Fargate task definition that runs
 *     infra/postgres/migrate.sh (compatibility layer + supabase/migrations)
 *     from inside the VPC. deploy-aws.yml runs it after every deployment;
 *     nothing listens or runs between deployments.
 *
 * Production users stay on Supabase until the cutover (D60): nothing reads
 * this database yet.
 */
export class DatabaseStack extends Stack {
  readonly cluster: rds.DatabaseCluster;
  readonly securityGroup: ec2.SecurityGroup;
  readonly masterSecret: secretsmanager.ISecret;
  /** Password of the role authenticator; the migration task sets it (AWS8). */
  readonly authenticatorSecret: secretsmanager.Secret;
  readonly migrationTask: ecs.FargateTaskDefinition;
  readonly migrationSecurityGroup: ec2.SecurityGroup;
  /** Assumed by Aurora to invoke the cron functions with aws_lambda (AWS9). */
  readonly lambdaInvokeRole: iam.Role;

  constructor(scope: Construct, id: string, props: DatabaseStackProps) {
    super(scope, id, props);
    const { config, network } = props;
    const settings = DATABASE_SETTINGS[config.stage];
    const { vpc } = network;
    const isolated: ec2.SubnetSelection = { subnetType: ec2.SubnetType.PRIVATE_ISOLATED };

    this.securityGroup = new ec2.SecurityGroup(this, 'DatabaseSecurityGroup', {
      vpc,
      description: 'Aurora PostgreSQL: only from the security groups that need the database',
      allowAllOutbound: false,
    });

    const parameterGroup = new rds.ParameterGroup(this, 'ClusterParameters', {
      engine: rds.DatabaseClusterEngine.auroraPostgres({ version: ENGINE_VERSION }),
      description: 'Transport Aurora PostgreSQL: pg_cron, TLS only (AWS5)',
      parameters: {
        shared_preload_libraries: 'pg_stat_statements,pg_cron',
        'cron.database_name': DATABASE_NAME,
        'rds.force_ssl': '1',
        // Connections and errors go to CloudWatch; statements never do (they
        // can carry personal data or invitation tokens as literals). Besides
        // log_statement, log_min_error_statement must be raised to panic:
        // its default (error) logs the text of every statement that fails.
        log_connections: '1',
        log_disconnections: '1',
        log_statement: 'none',
        log_min_error_statement: 'panic',
      },
    });

    const writer = rds.ClusterInstance.serverlessV2('writer', {
      autoMinorVersionUpgrade: true,
      publiclyAccessible: false,
    });
    const readers = Array.from({ length: settings.readers }, (_, i) =>
      rds.ClusterInstance.serverlessV2(`reader${i + 1}`, {
        autoMinorVersionUpgrade: true,
        publiclyAccessible: false,
        scaleWithWriter: true,
      }),
    );

    // The cluster's PostgreSQL log, created here with its retention (instead
    // of cloudwatchLogsRetention, which adds a Lambda function to set it).
    const clusterIdentifier = `transport-${config.stage}`;
    const clusterLogs = new logs.LogGroup(this, 'ClusterLogs', {
      logGroupName: `/aws/rds/cluster/${clusterIdentifier}/postgresql`,
      retention: settings.logRetention,
      removalPolicy:
        settings.removalPolicy === RemovalPolicy.RETAIN
          ? RemovalPolicy.RETAIN
          : RemovalPolicy.DESTROY,
    });

    this.cluster = new rds.DatabaseCluster(this, 'Cluster', {
      clusterIdentifier,
      engine: rds.DatabaseClusterEngine.auroraPostgres({ version: ENGINE_VERSION }),
      credentials: rds.Credentials.fromUsername(MASTER_USERNAME),
      manageMasterUserPassword: true,
      defaultDatabaseName: DATABASE_NAME,
      port: DATABASE_PORT,
      vpc,
      vpcSubnets: isolated,
      securityGroups: [this.securityGroup],
      writer,
      readers,
      serverlessV2MinCapacity: settings.minCapacity,
      serverlessV2MaxCapacity: settings.maxCapacity,
      ...(settings.minCapacity === 0 && settings.autoPause
        ? { serverlessV2AutoPauseDuration: settings.autoPause }
        : {}),
      parameterGroup,
      storageEncrypted: true,
      iamAuthentication: true,
      deletionProtection: true,
      backup: { retention: settings.backupRetention, preferredWindow: '08:00-09:00' },
      preferredMaintenanceWindow: 'sun:09:30-sun:10:30',
      cloudwatchLogsExports: ['postgresql'],
      copyTagsToSnapshot: true,
      removalPolicy: settings.removalPolicy,
    });
    this.cluster.node.addDependency(clusterLogs);

    // The secret RDS creates and rotates (manageMasterUserPassword). It holds
    // only `username` and `password`.
    const cfnCluster = this.cluster.node.defaultChild as rds.CfnDBCluster;
    this.masterSecret = secretsmanager.Secret.fromSecretCompleteArn(
      this,
      'MasterSecret',
      cfnCluster.attrMasterUserSecretSecretArn,
    );

    // AWS9: pg_cron invokes the cron functions (transport-cron-*) with the
    // aws_lambda extension (supabase/migrations/20261216000000_lambda_cron_
    // invocations.sql). Aurora assumes this role for it, and reaches Lambda
    // through the interface endpoint of TransportFunctions (no NAT Gateway).
    // The function names are fixed, so this stack needs no reference to that
    // one.
    this.lambdaInvokeRole = new iam.Role(this, 'LambdaInvokeRole', {
      assumedBy: new iam.ServicePrincipal('rds.amazonaws.com', {
        conditions: { StringEquals: { 'aws:SourceAccount': this.account } },
      }),
      description:
        'Aurora aws_lambda: invoke the cron functions transport-cron-* (AWS9) and the database functions transport-<stage>-db-* (AWS10) only',
    });
    this.lambdaInvokeRole.addToPolicy(
      new iam.PolicyStatement({
        sid: 'InvokeCronFunctions',
        actions: ['lambda:InvokeFunction'],
        resources: [cronFunctionArnPattern()],
      }),
    );
    // AWS10: the triggers of supabase/migrations signal the realtime
    // publisher (realtime-stack.ts), named transport-<stage>-db-*.
    this.lambdaInvokeRole.addToPolicy(
      new iam.PolicyStatement({
        sid: 'InvokeDatabaseFunctions',
        actions: ['lambda:InvokeFunction'],
        resources: [databaseFunctionArnPattern(config.stage)],
      }),
    );
    cfnCluster.associatedRoles = [
      { featureName: 'Lambda', roleArn: this.lambdaInvokeRole.roleArn },
    ];
    this.securityGroup.addEgressRule(
      network.endpointSecurityGroup,
      ec2.Port.tcp(443),
      'VPC endpoints: Lambda for aws_lambda (AWS9)',
    );
    Validations.of(this.lambdaInvokeRole).acknowledge({
      id: `AwsSolutions::AwsSolutions-IAM5[Resource::arn:<AWS::Partition>:lambda:<AWS::Region>:<AWS::AccountId>:function:transport-cron-*]`,
      reason:
        'Only the cron functions of this account, by their fixed name prefix (infra/functions/edge/catalog.ts). Naming each one would make the database stack depend on the functions stack and back.',
    });
    Validations.of(this.lambdaInvokeRole).acknowledge({
      id: `AwsSolutions::AwsSolutions-IAM5[Resource::arn:<AWS::Partition>:lambda:<AWS::Region>:<AWS::AccountId>:function:${DATABASE_LAMBDA_PREFIX(config.stage)}*]`,
      reason:
        'The database invokes a small family of functions named by convention (transport-<stage>-db-*), created by later stacks after this one; their ARNs cannot be referenced here without a dependency cycle.',
    });

    // The login of PostgREST (AWS8). compat/00_roles.sql creates the role
    // without login; the migration task (migrate-task.sh) gives it this
    // password on every run. Letters and digits only, so it never needs
    // quoting in a connection string.
    this.authenticatorSecret = new secretsmanager.Secret(this, 'AuthenticatorSecret', {
      description: 'Password of the PostgreSQL role authenticator, the login of PostgREST (AWS8)',
      generateSecretString: {
        secretStringTemplate: JSON.stringify({ username: AUTHENTICATOR_USERNAME }),
        generateStringKey: 'password',
        passwordLength: 40,
        excludePunctuation: true,
        includeSpace: false,
      },
      removalPolicy:
        settings.removalPolicy === RemovalPolicy.RETAIN
          ? RemovalPolicy.RETAIN
          : RemovalPolicy.DESTROY,
    });

    // ---------------------------------------------------------------------
    // Migration task
    // ---------------------------------------------------------------------

    this.migrationSecurityGroup = new ec2.SecurityGroup(this, 'MigrationSecurityGroup', {
      vpc,
      description: 'Database migration task: PostgreSQL to the cluster, HTTPS to AWS endpoints',
      // The isolated subnets have no route to the internet; outbound traffic
      // can only reach the VPC endpoints (ECR, logs, Secrets Manager), the S3
      // gateway endpoint (image layers) and the database.
      allowAllOutbound: true,
    });
    this.securityGroup.addIngressRule(
      this.migrationSecurityGroup,
      ec2.Port.tcp(DATABASE_PORT),
      'Migration task',
    );

    const migrationCluster = new ecs.Cluster(this, 'MigrationCluster', {
      vpc,
      containerInsightsV2: ecs.ContainerInsights.ENABLED,
    });

    const migrationLogs = new logs.LogGroup(this, 'MigrationLogs', {
      retention: settings.logRetention,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    this.migrationTask = new ecs.FargateTaskDefinition(this, 'MigrationTask', {
      cpu: 256,
      memoryLimitMiB: 512,
      runtimePlatform: {
        cpuArchitecture: ecs.CpuArchitecture.X86_64,
        operatingSystemFamily: ecs.OperatingSystemFamily.LINUX,
      },
    });
    this.migrationTask.addContainer('migrate', {
      image: ecs.ContainerImage.fromAsset(REPO_ROOT, {
        file: 'infra/postgres/migrator.Dockerfile',
        platform: Platform.LINUX_AMD64,
        // Only what the image copies (migrator.Dockerfile) is staged and
        // hashed: a change elsewhere in the repository does not rebuild it.
        ignoreMode: IgnoreMode.DOCKER,
        exclude: [
          '*',
          '!infra',
          'infra/*',
          '!infra/postgres',
          'infra/postgres/*',
          '!infra/postgres/migrator.Dockerfile',
          '!infra/postgres/migrate.sh',
          '!infra/postgres/migrate-task.sh',
          '!infra/postgres/compat',
          '!infra/postgres/rewrites',
          '!infra/postgres/smoke',
          '!supabase',
          'supabase/*',
          '!supabase/migrations',
        ],
      }),
      essential: true,
      readonlyRootFilesystem: false,
      logging: ecs.LogDrivers.awsLogs({ logGroup: migrationLogs, streamPrefix: 'migrate' }),
      // Connection settings only; the password comes from the secret below.
      environment: {
        PGHOST: this.cluster.clusterEndpoint.hostname,
        PGPORT: String(DATABASE_PORT),
        PGDATABASE: DATABASE_NAME,
        PGUSER: MASTER_USERNAME,
        PGSSLMODE: 'verify-full',
        PGSSLROOTCERT: '/etc/ssl/rds/global-bundle.pem',
        // migrate-task.sh adds the smoke test accounts only in staging.
        STAGE: config.stage,
        // migrate-task.sh points app_realtime.publisher here (AWS10).
        REALTIME_PUBLISHER_ARN: `arn:${Aws.PARTITION}:lambda:${Aws.REGION}:${Aws.ACCOUNT_ID}:function:${databaseLambdaName(config.stage, REALTIME_PUBLISHER)}`,
      },
      secrets: {
        PGPASSWORD: ecs.Secret.fromSecretsManager(this.masterSecret, 'password'),
        AUTHENTICATOR_PASSWORD: ecs.Secret.fromSecretsManager(this.authenticatorSecret, 'password'),
      },
    });

    // ---------------------------------------------------------------------
    // What other blocks and deploy-aws.yml need
    // ---------------------------------------------------------------------

    const parameters: Record<keyof typeof DATABASE_PARAMETERS, string> = {
      endpoint: this.cluster.clusterEndpoint.hostname,
      port: String(DATABASE_PORT),
      secretArn: this.masterSecret.secretArn,
      securityGroupId: this.securityGroup.securityGroupId,
      clusterArn: this.cluster.clusterArn,
      authenticatorSecretArn: this.authenticatorSecret.secretArn,
    };
    for (const [key, value] of Object.entries(parameters)) {
      new ssm.StringParameter(this, `Parameter${key[0]?.toUpperCase()}${key.slice(1)}`, {
        parameterName: DATABASE_PARAMETERS[key as keyof typeof DATABASE_PARAMETERS],
        stringValue: value,
        description: `Transport database (AWS5): ${key}`,
      });
    }

    // Read by the "Apply database migrations" step of deploy-aws.yml.
    new CfnOutput(this, 'MigrationClusterName', { value: migrationCluster.clusterName });
    new CfnOutput(this, 'MigrationTaskDefinitionArn', {
      value: this.migrationTask.taskDefinitionArn,
    });
    new CfnOutput(this, 'MigrationLogGroupName', { value: migrationLogs.logGroupName });
    new CfnOutput(this, 'MigrationSubnetIds', {
      value: vpc.selectSubnets(isolated).subnetIds.join(','),
    });
    new CfnOutput(this, 'MigrationSecurityGroupId', {
      value: this.migrationSecurityGroup.securityGroupId,
    });

    Validations.of(this.migrationTask).acknowledge(
      {
        id: 'AwsSolutions::AwsSolutions-ECS2',
        reason:
          'The environment holds only connection settings (host, port, database, user, TLS mode and CA path) and the stage, none of them secret. The passwords are injected from Secrets Manager.',
      },
      {
        id: 'AwsSolutions::AwsSolutions-IAM5[Resource::*]',
        reason:
          'CDK grants the execution role ecr:GetAuthorizationToken, which only exists with Resource "*" (the ECR API has no resource for it). Every other action is scoped to the image repository, the log group and the database secrets.',
      },
    );
    Validations.of(this.authenticatorSecret).acknowledge({
      id: 'AwsSolutions::AwsSolutions-SMG4',
      reason:
        'Rotating it needs PostgREST to restart with the new password at the same moment; for now it changes by replacing the secret and redeploying (migrate-task.sh sets the role password on every run). Automatic rotation is a follow-up of AWS8.',
    });
  }
}

/** AWS5 · Database (Aurora PostgreSQL). */
export const databaseStacks: StackFactory = (scope, { config, env, network }) =>
  new DatabaseStack(scope, 'TransportDatabase', {
    env,
    config,
    network,
    terminationProtection: config.stage === 'production',
    description:
      'Transport database: Aurora PostgreSQL Serverless v2 and the migration task (AWS5)',
  });
