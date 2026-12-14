import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Aspects,
  Aws,
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  type StackProps,
} from 'aws-cdk-lib';
import * as appsync from 'aws-cdk-lib/aws-appsync';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import type { Stage, StageConfig } from '../config.js';
import { API_PARAMETERS } from './api-stack.js';
import { reserveConcurrency } from './concurrency.js';
import { databaseLambdaName, REALTIME_PUBLISHER } from './database-stack.js';
import type { StackFactory } from './types.js';

export interface RealtimeSettings {
  readonly logRetention: logs.RetentionDays;
}

export const REALTIME_SETTINGS: Record<Stage, RealtimeSettings> = {
  staging: { logRetention: logs.RetentionDays.ONE_MONTH },
  production: { logRetention: logs.RetentionDays.ONE_YEAR },
};

/** What the web, the app and deploy-aws.yml read (SSM). */
export const REALTIME_PARAMETERS = {
  /** HTTP domain of the Event API: REALTIME_HOST of the apps. */
  httpDomain: '/transport/realtime/http-domain',
  /** Real-time (WebSocket) domain of the Event API. */
  realtimeDomain: '/transport/realtime/realtime-domain',
} as const;

/** The channel namespaces; the channels inside are in the migration 20261217000000_realtime_signals. */
export const CHANNEL_NAMESPACES = ['chat', 'user', 'refresh'] as const;

/** The publisher's name: Postgres invokes it by ARN (database-stack.ts gives the cluster that right). */
export const realtimePublisherName = (stage: Stage) =>
  databaseLambdaName(stage, REALTIME_PUBLISHER);

/** A Cognito access token (with or without "Bearer "): AppSync refuses anything else before calling the authorizer. */
export const TOKEN_PATTERN = '^(Bearer )?[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$';

const FUNCTIONS_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', 'functions');
const REPO_ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..');

export interface RealtimeStackProps extends StackProps {
  readonly config: StageConfig;
  readonly settings: RealtimeSettings;
}

/**
 * Realtime on AWS (AWS10, docs/plan-aws.md §3): an AppSync Events API in
 * place of Supabase Realtime.
 *
 *   change in Postgres --trigger--> app_realtime.signal() --aws_lambda-->
 *   publisher (IAM) --POST /event--> AppSync Events --WebSocket--> web, app
 *   --reload through PostgREST (RLS)
 *
 *   - Clients connect and subscribe with their Cognito access token. The
 *     Lambda authorizer asks Postgres through PostgREST (AWS8) with that
 *     token, so the RLS policies decide every subscription: nobody follows a
 *     channel whose rows they could not read.
 *   - Only the publisher's role publishes (AWS_IAM); clients never do.
 *   - Events are signals ("rows of this table changed"), never row data:
 *     clients reload what they show through PostgREST.
 *
 * Production users stay on Supabase Realtime until the cutover (D60): the
 * apps use this API only with DATA_BACKEND=aws and REALTIME_HOST.
 */
export class RealtimeStack extends Stack {
  readonly api: appsync.EventApi;
  readonly authorizer: nodejs.NodejsFunction;
  readonly publisher: nodejs.NodejsFunction;

  constructor(scope: Construct, id: string, props: RealtimeStackProps) {
    super(scope, id, props);
    const { config, settings } = props;
    const removalPolicy =
      config.stage === 'production' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;
    const dataUrl = ssm.StringParameter.valueForStringParameter(this, API_PARAMETERS.url);

    const bundling: nodejs.BundlingOptions = {
      externalModules: [],
      minify: true,
      sourceMap: true,
      target: 'node26',
      forceDockerBundling: false,
    };
    const functionDefaults = {
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_26_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 256,
      loggingFormat: lambda.LoggingFormat.TEXT,
      projectRoot: REPO_ROOT,
      depsLockFilePath: join(REPO_ROOT, 'pnpm-lock.yaml'),
      bundling,
    };

    // -----------------------------------------------------------------
    // Authorizer: asks Postgres with the user's token
    // -----------------------------------------------------------------
    const authorizerLogs = new logs.LogGroup(this, 'AuthorizerLogs', {
      retention: settings.logRetention,
      removalPolicy,
    });
    const authorizerRole = new iam.Role(this, 'AuthorizerRole', {
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
      description: 'Realtime authorizer: write its own logs only (AWS10)',
    });
    authorizerLogs.grantWrite(authorizerRole);
    this.authorizer = new nodejs.NodejsFunction(this, 'Authorizer', {
      ...functionDefaults,
      description: 'Authorizes AppSync Events connects and subscribes through Postgres RLS (AWS10)',
      entry: join(FUNCTIONS_DIR, 'realtime-authorizer', 'handler.ts'),
      timeout: Duration.seconds(8),
      role: authorizerRole,
      logGroup: authorizerLogs,
      environment: { DATA_URL: dataUrl, NODE_OPTIONS: '--enable-source-maps' },
    });
    reserveConcurrency(this.authorizer, 'realtime-authorizer', config.stage);

    // -----------------------------------------------------------------
    // Event API
    // -----------------------------------------------------------------
    const lambdaAuth: appsync.AppSyncAuthProvider = {
      authorizationType: appsync.AppSyncAuthorizationType.LAMBDA,
      lambdaAuthorizerConfig: {
        handler: this.authorizer,
        // The authorizer returns its own ttl (60 s at most, never past the
        // token's expiry; 0 for a denial).
        resultsCacheTtl: Duration.seconds(60),
        validationRegex: TOKEN_PATTERN,
      },
    };
    const iamAuth: appsync.AppSyncAuthProvider = {
      authorizationType: appsync.AppSyncAuthorizationType.IAM,
    };
    this.api = new appsync.EventApi(this, 'EventApi', {
      apiName: `transport-${config.stage}-realtime`,
      authorizationConfig: {
        authProviders: [lambdaAuth, iamAuth],
        connectionAuthModeTypes: [appsync.AppSyncAuthorizationType.LAMBDA],
        defaultPublishAuthModeTypes: [appsync.AppSyncAuthorizationType.IAM],
        defaultSubscribeAuthModeTypes: [appsync.AppSyncAuthorizationType.LAMBDA],
      },
    });
    for (const name of CHANNEL_NAMESPACES) {
      this.api.addChannelNamespace(name, {
        authorizationConfig: {
          publishAuthModeTypes: [appsync.AppSyncAuthorizationType.IAM],
          subscribeAuthModeTypes: [appsync.AppSyncAuthorizationType.LAMBDA],
        },
      });
    }

    // Errors of the API to CloudWatch, with our own role and log group
    // (EventApi's logConfig adds a log retention Lambda and a managed policy).
    const apiLogs = new logs.LogGroup(this, 'EventApiLogs', {
      logGroupName: `/aws/appsync/apis/${this.api.apiId}`,
      retention: settings.logRetention,
      removalPolicy,
    });
    const apiLogsRole = new iam.Role(this, 'EventApiLogsRole', {
      assumedBy: new iam.ServicePrincipal('appsync.amazonaws.com', {
        conditions: { StringEquals: { 'aws:SourceAccount': Aws.ACCOUNT_ID } },
      }),
      description: 'AppSync Events: write errors to its own log group (AWS10)',
    });
    apiLogs.grantWrite(apiLogsRole);
    const cfnApi = this.api.node.defaultChild as appsync.CfnApi;
    cfnApi.addPropertyOverride('EventConfig.LogConfig', {
      CloudWatchLogsRoleArn: apiLogsRole.roleArn,
      LogLevel: 'ERROR',
    });

    // -----------------------------------------------------------------
    // Publisher: invoked by Postgres, publishes with IAM
    // -----------------------------------------------------------------
    const publisherLogs = new logs.LogGroup(this, 'PublisherLogs', {
      retention: settings.logRetention,
      removalPolicy,
    });
    const publisherRole = new iam.Role(this, 'PublisherRole', {
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
      description:
        'Realtime publisher: publish to the three channel namespaces, write its logs (AWS10)',
    });
    publisherLogs.grantWrite(publisherRole);
    publisherRole.addToPolicy(
      new iam.PolicyStatement({
        sid: 'PublishSignals',
        actions: ['appsync:EventPublish'],
        resources: CHANNEL_NAMESPACES.map((name) => `${this.api.apiArn}/channelNamespace/${name}`),
      }),
    );
    this.publisher = new nodejs.NodejsFunction(this, 'Publisher', {
      ...functionDefaults,
      functionName: realtimePublisherName(config.stage),
      description: 'Publishes the realtime signals that Postgres sends after each change (AWS10)',
      entry: join(FUNCTIONS_DIR, 'realtime-publisher', 'handler.ts'),
      timeout: Duration.seconds(10),
      role: publisherRole,
      logGroup: publisherLogs,
      environment: {
        EVENT_API_HTTP_DOMAIN: this.api.httpDns,
        NODE_OPTIONS: '--enable-source-maps',
      },
    });
    reserveConcurrency(this.publisher, 'realtime-publisher', config.stage);
    // Signals are best effort: a failed asynchronous invocation is not retried
    // (a late signal is worth nothing; clients reload when they reconnect).
    this.publisher.configureAsyncInvoke({ retryAttempts: 0, maxEventAge: Duration.minutes(1) });

    // -----------------------------------------------------------------
    // What the apps and the deployment read
    // -----------------------------------------------------------------
    const parameters: [keyof typeof REALTIME_PARAMETERS, string, string][] = [
      [
        'httpDomain',
        this.api.httpDns,
        'HTTP domain of the AppSync Events API, REALTIME_HOST of the apps (AWS10)',
      ],
      [
        'realtimeDomain',
        this.api.realtimeDns,
        'WebSocket domain of the AppSync Events API (AWS10)',
      ],
    ];
    for (const [key, value, description] of parameters) {
      new ssm.StringParameter(this, `Param${key[0]?.toUpperCase()}${key.slice(1)}`, {
        parameterName: REALTIME_PARAMETERS[key],
        stringValue: value,
        description,
      });
    }
    new CfnOutput(this, 'RealtimeHost', {
      value: this.api.httpDns,
      description: 'REALTIME_HOST of the web and the app',
    });
  }
}

/** The authorizer reads the data API URL that TransportApi (AWS8) publishes in SSM. */
const UPSTREAM_STACKS = ['TransportApi'] as const;

/** AWS10 · Realtime with AppSync Events. */
export const realtimeStacks: StackFactory = (scope, { config, env }) => {
  const stack = new RealtimeStack(scope, 'TransportRealtime', {
    env,
    config,
    settings: REALTIME_SETTINGS[config.stage],
    terminationProtection: config.stage === 'production',
    description:
      'Transport realtime: AppSync Events channels authorized by Postgres and published from it (AWS10)',
  });
  // Added once every stack exists (the registry creates them in the order of
  // the export names), before synthesis.
  Aspects.of(stack).add({
    visit(node) {
      if (node !== stack) return;
      for (const id of UPSTREAM_STACKS) {
        const upstream = scope.node.tryFindChild(id);
        if (upstream instanceof Stack) stack.node.addDependency(upstream);
      }
    },
  });
  return stack;
};
