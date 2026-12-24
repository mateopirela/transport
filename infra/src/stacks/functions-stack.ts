import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Aws,
  CfnOutput,
  Duration,
  RemovalPolicy,
  SecretValue,
  Stack,
  type StackProps,
  Validations,
} from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import type { Stage, StageConfig } from '../config.js';
import {
  CRON_FUNCTION_PREFIX,
  EDGE_FUNCTIONS,
  type EdgeFunctionSpec,
} from '../../functions/edge/catalog.ts';
import { ORIGIN_SECRET_NAME } from '../../functions/edge/origin.ts';
import { AUTH_PARAMETERS } from './auth-stack.js';
import { reserveConcurrency } from './concurrency.js';
import { databaseFunctionArnPattern } from './database-stack.js';
import type { NetworkStack } from './network-stack.js';
import {
  dependOnStacks,
  grantDataUrlRead,
  grantServiceTokenSigning,
  SERVICE_TOKEN_STACK_ID,
} from './service-token-stack.js';
import { grantFileFolder, STORAGE_PARAMETERS, STORAGE_STACK_ID } from './storage-stack.js';
import type { StackFactory } from './types.js';

/**
 * What changes between staging and production for the functions (AWS9). It
 * lives here and not in config.ts so the AWS blocks never edit the same lines.
 */
export interface FunctionsSettings {
  readonly logRetention: logs.RetentionDays;
}

export const FUNCTIONS_SETTINGS: Record<Stage, FunctionsSettings> = {
  staging: { logRetention: logs.RetentionDays.ONE_MONTH },
  production: { logRetention: logs.RetentionDays.ONE_YEAR },
};

/** SSM parameters for the web, the app and AWS11. */
export const FUNCTIONS_PARAMETERS = {
  dataApiSecretArn: '/transport/functions/data-api-secret-arn',
  /** AWS15: the secret CloudFront sends to the functions (api-stack.ts). */
  originSecretArn: '/transport/functions/origin-secret-arn',
  /** `/transport/functions/<name>/url` for each function with a URL. */
  urlPrefix: '/transport/functions',
} as const;

/** The data API names every function reads from the shared secret. */
export const DATA_API_SECRET_NAMES = [
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
] as const;

/**
 * AWS22: what redeem-invitation does in the user pool (cognito-accounts.ts):
 * look an operator up, create it, set its password, end its sessions, and
 * delete the account of a redemption that failed halfway.
 */
export const INVITED_ACCOUNT_ACTIONS = [
  'cognito-idp:AdminCreateUser',
  'cognito-idp:AdminDeleteUser',
  'cognito-idp:AdminGetUser',
  'cognito-idp:AdminSetUserPassword',
  'cognito-idp:AdminUserGlobalSignOut',
  'cognito-idp:ListUsers',
] as const;

const EDGE_DIR = join(
  fileURLToPath(new URL('.', import.meta.url)),
  '..',
  '..',
  'functions',
  'edge',
);
const REPO_ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..');

/** CamelCase id of a function name: `trip-route-path` -> `TripRoutePath`. */
export const constructIdOf = (name: string): string =>
  name
    .split('-')
    .map((part) => `${part[0]?.toUpperCase() ?? ''}${part.slice(1)}`)
    .join('');

export interface FunctionsStackProps extends StackProps {
  readonly config: StageConfig;
  readonly network: NetworkStack;
  readonly settings: FunctionsSettings;
}

/**
 * The Edge Functions on Lambda (AWS9, docs/plan-aws.md §3 and §8).
 *
 * - One Lambda per function of infra/functions/edge/catalog.ts, built from
 *   the same supabase/functions/<name>/handler.ts that Supabase runs, with
 *   infra/functions/edge/runtime.ts as the only layer in between. Node.js
 *   on ARM, outside the VPC: they call the internet (Expo, the email
 *   provider, the SAT, maps) and the data API, and there is no NAT Gateway.
 * - Browser-facing functions get a function URL without IAM auth, like the
 *   Edge Functions: each handler checks its caller (user token, invitation
 *   token) exactly as on Supabase, and answers CORS itself. AWS15 puts them
 *   behind the data API's CloudFront distribution and AWS WAF
 *   (`<DATA_URL>/functions/v1/<name>`): runtime.ts refuses requests without
 *   the origin secret CloudFront adds, generated here.
 * - The two cron functions get no URL. Aurora invokes them with aws_lambda
 *   (supabase/migrations/20261216000000_lambda_cron_invocations.sql) through
 *   the Lambda interface endpoint created here; IAM is the credential (the
 *   database's role in database-stack.ts). Their names are fixed,
 *   `transport-cron-<name>`, so neither side needs a reference to the other.
 * - Secrets in Secrets Manager instead of Supabase's Edge Function secrets
 *   and Vault: one shared data API secret and one per function. CDK creates
 *   them with empty placeholders; until Mateo fills them in, every function
 *   answers `not_configured` (infra/functions/edge/README.md).
 *
 * - operator-assistant (voice/text assistant for operators in transit) needs
 *   no special wiring: it is a catalog entry like the others. Its provider
 *   key is a secret name in the catalog (never a value), stored in its own
 *   secret, so the phone never sees it. While that secret is empty the
 *   function answers 503 with a degradation code.
 *
 * Production users stay on the Supabase Edge Functions until the cutover
 * (D60): nothing calls these URLs, and Aurora has no data yet.
 */
export class FunctionsStack extends Stack {
  readonly functions: Readonly<Record<string, nodejs.NodejsFunction>>;
  readonly urls: Readonly<Record<string, lambda.FunctionUrl>>;
  readonly dataApiSecret: secretsmanager.Secret;
  readonly originSecret: secretsmanager.Secret;
  /** None while the platform is idle (AWS30): there is no Aurora to use it. */
  readonly lambdaEndpoint?: ec2.InterfaceVpcEndpoint;

  constructor(scope: Construct, id: string, props: FunctionsStackProps) {
    super(scope, id, props);
    const { config, network, settings } = props;
    const production = config.stage === 'production';
    const secretRemoval = production ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;

    this.dataApiSecret = new secretsmanager.Secret(this, 'DataApiSecret', {
      description:
        'Data API of the Lambda functions: SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY (AWS9). Filled in by hand.',
      // Empty placeholders: every function answers not_configured until the
      // real values are stored. No key is ever in the template.
      secretStringValue: SecretValue.unsafePlainText(
        JSON.stringify(Object.fromEntries(DATA_API_SECRET_NAMES.map((name) => [name, '']))),
      ),
      removalPolicy: secretRemoval,
    });
    Validations.of(this.dataApiSecret).acknowledge({
      id: 'AwsSolutions-SMG4',
      reason:
        'The values are keys issued by the data API (Supabase today, PostgREST in AWS8); they are rotated there and stored here by hand. Secrets Manager cannot rotate them.',
    });

    // AWS15: the value CloudFront adds to every request it forwards to a
    // function URL (origin custom header, api-stack.ts). runtime.ts refuses
    // URL requests without it, so the only way in is CloudFront and AWS WAF.
    // Generated here; nobody needs to know it.
    this.originSecret = new secretsmanager.Secret(this, 'OriginSecret', {
      description:
        'Shared by the data API CloudFront distribution and the Lambda function URLs: requests without it are refused (AWS15). Generated.',
      generateSecretString: {
        secretStringTemplate: JSON.stringify({}),
        generateStringKey: ORIGIN_SECRET_NAME,
        passwordLength: 48,
        excludePunctuation: true,
        includeSpace: false,
      },
      removalPolicy: secretRemoval,
    });
    Validations.of(this.originSecret).acknowledge({
      id: 'AwsSolutions-SMG4',
      reason:
        'CloudFormation copies the value into the distribution origin headers when the API stack deploys; a rotation would break every function until that redeploy. Rotating both together is a follow-up of AWS15.',
    });
    new ssm.StringParameter(this, 'OriginSecretArnParameter', {
      parameterName: FUNCTIONS_PARAMETERS.originSecretArn,
      stringValue: this.originSecret.secretArn,
      description: 'Secret that CloudFront sends to the Lambda function URLs (AWS15)',
    });

    const functions: Record<string, nodejs.NodejsFunction> = {};
    const urls: Record<string, lambda.FunctionUrl> = {};
    for (const spec of EDGE_FUNCTIONS) {
      const fn = this.edgeFunction(spec, settings, secretRemoval);
      reserveConcurrency(fn, spec.name, config.stage);
      functions[spec.name] = fn;
      if (spec.kind === 'url') {
        const url = fn.addFunctionUrl({ authType: lambda.FunctionUrlAuthType.NONE });
        urls[spec.name] = url;
        new ssm.StringParameter(this, `${constructIdOf(spec.name)}UrlParameter`, {
          parameterName: `${FUNCTIONS_PARAMETERS.urlPrefix}/${spec.name}/url`,
          stringValue: url.url,
          description: `Function URL of ${spec.name} (AWS9)`,
        });
        new CfnOutput(this, `${constructIdOf(spec.name)}Url`, {
          value: url.url,
          description: `Function URL of the Edge Function ${spec.name} on Lambda`,
        });
      }
    }
    this.functions = functions;
    this.urls = urls;

    new ssm.StringParameter(this, 'DataApiSecretArnParameter', {
      parameterName: FUNCTIONS_PARAMETERS.dataApiSecretArn,
      stringValue: this.dataApiSecret.secretArn,
      description: 'Secret with the data API of the Lambda functions (AWS9)',
    });

    if (config.idle) return;

    // Aurora (isolated subnets, no NAT) reaches Lambda only through this
    // endpoint. Its policy lets principals of this account invoke the cron
    // functions and nothing else.
    this.lambdaEndpoint = new ec2.InterfaceVpcEndpoint(this, 'LambdaEndpoint', {
      vpc: network.vpc,
      service: ec2.InterfaceVpcEndpointAwsService.LAMBDA,
      subnets: { subnets: network.vpc.isolatedSubnets.slice(0, config.interfaceEndpointAzs) },
      securityGroups: [network.endpointSecurityGroup],
      privateDnsEnabled: true,
      open: false,
    });
    this.lambdaEndpoint.addToPolicy(
      new iam.PolicyStatement({
        sid: 'InvokeCronFunctionsOnly',
        principals: [new iam.AnyPrincipal()],
        actions: ['lambda:InvokeFunction'],
        resources: [cronFunctionArnPattern()],
        conditions: { StringEquals: { 'aws:PrincipalAccount': Aws.ACCOUNT_ID } },
      }),
    );
    // AWS10: and the realtime publisher (transport-<stage>-db-*), which the
    // database triggers signal with aws_lambda.
    this.lambdaEndpoint.addToPolicy(
      new iam.PolicyStatement({
        sid: 'InvokeDatabaseFunctionsOnly',
        principals: [new iam.AnyPrincipal()],
        actions: ['lambda:InvokeFunction'],
        resources: [databaseFunctionArnPattern(config.stage)],
        conditions: { StringEquals: { 'aws:PrincipalAccount': Aws.ACCOUNT_ID } },
      }),
    );
  }

  private filesBucket?: string;

  /** The files bucket of TransportStorage (AWS6), one SSM lookup per stack. */
  private filesBucketName(): string {
    this.filesBucket ??= ssm.StringParameter.valueForStringParameter(
      this,
      STORAGE_PARAMETERS.bucketName,
    );
    return this.filesBucket;
  }

  /**
   * AWS21: whose sessions the functions accept (cognito-caller.ts): the pool
   * of TransportAuth and its two app clients, read from SSM at deploy time.
   * Public ids, not secrets.
   */
  private cognitoSettings(): Record<string, string> {
    const parameter = (name: string) => ssm.StringParameter.valueForStringParameter(this, name);
    return {
      COGNITO_USER_POOL_ID: parameter(AUTH_PARAMETERS.userPoolId),
      COGNITO_CLIENT_IDS: [
        parameter(AUTH_PARAMETERS.webClientId),
        parameter(AUTH_PARAMETERS.mobileClientId),
      ].join(','),
    };
  }

  private edgeFunction(
    spec: EdgeFunctionSpec,
    settings: FunctionsSettings,
    secretRemoval: RemovalPolicy,
  ): nodejs.NodejsFunction {
    const id = constructIdOf(spec.name);
    const cron = spec.kind === 'invoke';

    // The function's own secret: its provider keys and settings. The cron
    // functions also get a generated dispatch secret (runtime.ts sends it
    // to the handler, so nobody ever needs to know it).
    const template = Object.fromEntries(spec.secretNames.map((name) => [name, '']));
    const ownSecret = new secretsmanager.Secret(this, `${id}Secret`, {
      description: `Secrets and settings of the Lambda function ${spec.name} (AWS9).${
        spec.secretNames.length ? ` Filled in by hand: ${spec.secretNames.join(', ')}.` : ''
      }`,
      ...(spec.generatedSecret
        ? {
            generateSecretString: {
              secretStringTemplate: JSON.stringify(template),
              generateStringKey: spec.generatedSecret,
              passwordLength: 48,
              excludePunctuation: true,
              includeSpace: false,
            },
          }
        : { secretStringValue: SecretValue.unsafePlainText(JSON.stringify(template)) }),
      removalPolicy: secretRemoval,
    });
    Validations.of(ownSecret).acknowledge({
      id: 'AwsSolutions-SMG4',
      reason: spec.generatedSecret
        ? 'The generated dispatch secret is only shared between this function and its own adapter (runtime.ts); the provider keys next to it are issued and rotated by each provider. Rotation is a follow-up.'
        : 'The values are keys issued by external providers (maps, CFDI, email); they are rotated there and stored here by hand.',
    });

    const logGroup = new logs.LogGroup(this, `${id}Logs`, {
      retention: settings.logRetention,
      removalPolicy: secretRemoval,
    });

    // Its logs, its two secrets and signing its service tokens (AWS13).
    const role = new iam.Role(this, `${id}Role`, {
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
      description: `Lambda function ${spec.name}: write its logs, read its secrets, sign service tokens (AWS9, AWS13)`,
    });
    logGroup.grantWrite(role);
    this.dataApiSecret.grantRead(role);
    ownSecret.grantRead(role);
    if (!cron) this.originSecret.grantRead(role);
    const serviceTokenKeyArn = grantServiceTokenSigning(role);
    const dataUrlParameter = grantDataUrlRead(role);
    // AWS14: its folder of the files bucket (TransportStorage, read from SSM
    // at deploy time), with the same upload rules as the storage signer.
    const filesBucket = spec.files ? this.filesBucketName() : undefined;
    if (spec.files && filesBucket) {
      const objects = `arn:${Aws.PARTITION}:s3:::${filesBucket}/${spec.files.folder}/*`;
      grantFileFolder(role, [objects], { write: spec.files.write });
      Validations.of(role).acknowledge({
        id: 'AwsSolutions-IAM5',
        reason: `Object keys are random file names inside the ${spec.files.folder} folder of the files bucket; a policy cannot list them. Postgres authorizes each file before it is signed or registered.`,
      });
    }

    // AWS22: the accounts of invited operators, in our pool only. Cognito has
    // no resource or condition narrower than the pool for these actions.
    const invitedAccounts: Record<string, string> = {};
    if (spec.managesInvitedAccounts) {
      const userPoolId = ssm.StringParameter.valueForStringParameter(
        this,
        AUTH_PARAMETERS.userPoolId,
      );
      invitedAccounts.COGNITO_USER_POOL_ID = userPoolId;
      role.addToPolicy(
        new iam.PolicyStatement({
          sid: 'InvitedOperatorAccounts',
          actions: [...INVITED_ACCOUNT_ACTIONS],
          resources: [
            `arn:${Aws.PARTITION}:cognito-idp:${Aws.REGION}:${Aws.ACCOUNT_ID}:userpool/${userPoolId}`,
          ],
        }),
      );
    }

    const fn = new nodejs.NodejsFunction(this, id, {
      description: `Edge Function ${spec.name} on Lambda (AWS9)`,
      ...(cron ? { functionName: `${CRON_FUNCTION_PREFIX}${spec.name}` } : {}),
      entry: join(EDGE_DIR, 'entries', `${spec.name}.ts`),
      handler: 'handler',
      // cdk-nag (AwsSolutions-L1) asks for the newest Node.js runtime; 26
      // is it in aws-cdk-lib 2.279, as in AWS6. The code also runs on 24.
      runtime: lambda.Runtime.NODEJS_26_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: spec.memoryMb,
      timeout: Duration.seconds(spec.timeoutSeconds),
      role,
      logGroup,
      loggingFormat: lambda.LoggingFormat.TEXT,
      environment: {
        // Later secrets win (secrets.ts): the origin secret goes last, so a
        // value typed into the function's own secret never replaces it.
        FUNCTION_SECRET_ARNS: [
          this.dataApiSecret.secretArn,
          ownSecret.secretArn,
          ...(cron ? [] : [this.originSecret.secretArn]),
        ].join(','),
        // AWS13: where PostgREST on AWS is (read at run time, see
        // data-url.ts) and the key the service tokens are signed with.
        DATA_URL_PARAMETER: dataUrlParameter,
        SERVICE_TOKEN_KEY_ARN: serviceTokenKeyArn,
        ...(filesBucket ? { FILES_BUCKET: filesBucket } : {}),
        ...(spec.checksCaller ? this.cognitoSettings() : {}),
        ...invitedAccounts,
        LOG_LEVEL: 'info',
        NODE_OPTIONS: '--enable-source-maps',
      },
      // A cron run that failed is not repeated by Lambda: the next pg_cron
      // run picks up what is still pending, and the handlers keep their own
      // retries (record_notification_dispatch).
      ...(cron ? { retryAttempts: 0, maxEventAge: Duration.minutes(5) } : {}),
      projectRoot: REPO_ROOT,
      depsLockFilePath: join(REPO_ROOT, 'pnpm-lock.yaml'),
      bundling: {
        // The SDK goes inside the bundle: the function does not depend on
        // the version that the runtime happens to ship.
        externalModules: [],
        minify: true,
        sourceMap: true,
        target: 'node26',
        forceDockerBundling: false,
      },
    });
    return fn;
  }
}

/** The ARNs of the cron functions, for the endpoint policy and the database's role. */
export function cronFunctionArnPattern(): string {
  return `arn:${Aws.PARTITION}:lambda:${Aws.REGION}:${Aws.ACCOUNT_ID}:function:${CRON_FUNCTION_PREFIX}*`;
}

/** AWS9 · Lambda functions. */
export const functionsStacks: StackFactory = (scope, { config, env, network }) => {
  const stack = new FunctionsStack(scope, 'TransportFunctions', {
    env,
    config,
    network,
    settings: FUNCTIONS_SETTINGS[config.stage],
    terminationProtection: config.stage === 'production',
    description:
      'Transport Edge Functions on Lambda, the Lambda endpoint for Aurora and their secrets (AWS9)',
  });
  // AWS13: reads the signing key from its SSM parameter at deploy time;
  // AWS14: and the files bucket of TransportStorage; AWS21: and the user pool.
  dependOnStacks(scope, stack, [SERVICE_TOKEN_STACK_ID, STORAGE_STACK_ID, 'TransportAuth']);
  return stack;
};
