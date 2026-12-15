import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  type StackProps,
  Validations,
} from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import type { Stage, StageConfig } from '../config.js';
import { ORIGIN_SECRET_NAME } from '../../functions/edge/origin.ts';
import { BUCKETS } from '../../functions/storage-signer/core.js';
import { PENDING_UPLOAD_DAYS, PENDING_UPLOAD_TAG } from '../../functions/storage-signer/pending.ts';
import { AMPLIFY_WEB_ORIGINS } from '../web-origins.js';
import { reserveConcurrency } from './concurrency.js';
import {
  dependOnStacks,
  grantDataUrlRead,
  grantServiceTokenSigning,
  SERVICE_TOKEN_STACK_ID,
} from './service-token-stack.js';
import type { StackFactory } from './types.js';

/**
 * What changes between staging and production for files (AWS6). It lives
 * here and not in config.ts so the AWS blocks never edit the same lines.
 */
export interface StorageSettings {
  /**
   * Web origins that may call the signer and PUT to the bucket from a
   * browser (CORS). CORS is not what protects the files (every request needs
   * a valid user token and a signature); it keeps other sites' scripts from
   * reading the answers.
   */
  readonly webOrigins: readonly string[];
  /** Days a replaced or deleted version is kept (versioning is on). */
  readonly noncurrentVersionDays: number;
  /** Days the S3 server access logs are kept. */
  readonly accessLogDays: number;
  readonly logRetention: logs.RetentionDays;
  /**
   * AWS14: whether the signer's data API secret starts as
   * `{ "dataBackend": "aws" }` (PostgREST on AWS with the service token of
   * AWS13) instead of an empty placeholder. Staging has no other database
   * than Aurora; production keeps the placeholder until the cutover
   * (docs/runbook-corte-aws.md §4, T+38).
   */
  readonly awsDataBackendByDefault: boolean;
}

export const STORAGE_SETTINGS: Record<Stage, StorageSettings> = {
  staging: {
    // The local web and the one on Amplify (AWS16). The function URL CORS
    // takes exact origins only, so the address of a single deployment
    // (`https://<id>--transport-web.amplify.app`) cannot upload. Server-side
    // calls (signed downloads) need no CORS.
    webOrigins: [
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      'http://localhost:3020',
      'http://127.0.0.1:3020',
      AMPLIFY_WEB_ORIGINS.staging,
    ],
    noncurrentVersionDays: 7,
    accessLogDays: 30,
    logRetention: logs.RetentionDays.ONE_MONTH,
    awsDataBackendByDefault: true,
  },
  production: {
    // The web of the users today (Vercel) and the one of the cutover (AWS16).
    webOrigins: ['https://transport-five-delta.vercel.app', AMPLIFY_WEB_ORIGINS.production],
    noncurrentVersionDays: 30,
    accessLogDays: 365,
    logRetention: logs.RetentionDays.ONE_YEAR,
    awsDataBackendByDefault: false,
  },
};

/** SSM parameters for the web, the app and AWS11 (copy of the files). */
export const STORAGE_PARAMETERS = {
  bucketName: '/transport/storage/bucket-name',
  signerUrl: '/transport/storage/signer-url',
  dataApiSecretArn: '/transport/storage/data-api-secret-arn',
  /** AWS15: the secret CloudFront sends to the signer (api-stack.ts). */
  originSecretArn: '/transport/storage/origin-secret-arn',
} as const;

/**
 * Lets `role` sign uploads to and read one folder of the files bucket
 * (`objects` is that folder's object ARN pattern, `<bucket ARN>/<folder>/*`),
 * with the rules every presigned PUT must follow (AWS6, AWS14): it carries
 * If-None-Match (never overwrites a file) and the pending tag (the lifecycle
 * rule removes it if nobody confirms it). A presigned URL runs with the
 * signer's role, so these denies bind every URL it signs. Used by the storage
 * signer and by the Edge Functions on Lambda that take files
 * (functions-stack.ts).
 */
export function grantFileFolder(
  role: iam.Role,
  objects: readonly string[],
  access: { write: boolean },
): void {
  role.addToPolicy(
    new iam.PolicyStatement({
      sid: access.write ? 'PutAndGetFiles' : 'GetFiles',
      actions: access.write
        ? ['s3:PutObject', 's3:GetObject', 's3:PutObjectTagging', 's3:DeleteObjectTagging']
        : ['s3:GetObject'],
      resources: [...objects],
    }),
  );
  if (!access.write) return;
  role.addToPolicy(
    new iam.PolicyStatement({
      sid: 'NeverOverwrite',
      effect: iam.Effect.DENY,
      actions: ['s3:PutObject'],
      resources: [...objects],
      conditions: { Null: { 's3:if-none-match': 'true' } },
    }),
  );
  role.addToPolicy(
    new iam.PolicyStatement({
      sid: 'UploadsArePending',
      effect: iam.Effect.DENY,
      actions: ['s3:PutObject'],
      resources: [...objects],
      conditions: {
        StringNotEquals: {
          [`s3:RequestObjectTag/${PENDING_UPLOAD_TAG.key}`]: PENDING_UPLOAD_TAG.value,
        },
      },
    }),
  );
}

const FUNCTIONS_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', 'functions');
const REPO_ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..');

export interface StorageStackProps extends StackProps {
  readonly config: StageConfig;
  readonly settings: StorageSettings;
}

/**
 * Files in S3 with signed URLs (AWS6, docs/plan-aws.md §3 and §3.1).
 *
 * - One private bucket for the five Supabase buckets, each one a folder
 *   (`documents/…`, `evidence/…`, `chat/…`, `trip-documents/…`,
 *   `invoices/…`): public access blocked, ACLs off, SSE-S3 with bucket keys
 *   and SSE-C blocked, TLS only, versioning, access logs.
 * - The storage-signer Lambda behind a function URL. It holds no rules: it
 *   asks Postgres (storage_object_access, the RLS policies of
 *   storage.objects) with the user's token and signs only what Postgres
 *   allows. Its role can only put and get objects in those five folders,
 *   and every put must carry If-None-Match (files are never overwritten).
 * - The data API secret (URL, anon key, service role key) the Lambda reads.
 *   CDK creates it with a placeholder; Mateo fills it in
 *   (infra/functions/storage-signer/README.md). Until then the signer
 *   answers 503 and nothing else changes.
 *
 * Production users stay on Supabase Storage (STORAGE_BACKEND=supabase is the
 * default of the web and the app) until the cutover (D60).
 */
export class StorageStack extends Stack {
  readonly bucket: s3.Bucket;
  readonly accessLogs: s3.Bucket;
  readonly signer: nodejs.NodejsFunction;
  readonly signerUrl: lambda.FunctionUrl;
  readonly dataApiSecret: secretsmanager.Secret;
  readonly originSecret: secretsmanager.Secret;

  constructor(scope: Construct, id: string, props: StorageStackProps) {
    super(scope, id, props);
    const { config, settings } = props;
    const production = config.stage === 'production';

    this.accessLogs = new s3.Bucket(this, 'AccessLogs', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      lifecycleRules: [
        { id: 'expire-access-logs', expiration: Duration.days(settings.accessLogDays) },
      ],
      removalPolicy: RemovalPolicy.RETAIN,
    });
    Validations.of(this.accessLogs).acknowledge({
      id: 'AwsSolutions-S1',
      reason:
        'This is the access log bucket of the files bucket; logging it into itself would loop.',
    });

    this.bucket = new s3.Bucket(this, 'Files', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      encryption: s3.BucketEncryption.S3_MANAGED,
      bucketKeyEnabled: true,
      blockedEncryptionTypes: [s3.BlockedEncryptionType.SSE_C],
      enforceSSL: true,
      minimumTLSVersion: 1.2,
      versioned: true,
      serverAccessLogsBucket: this.accessLogs,
      serverAccessLogsPrefix: 'files/',
      cors: [
        {
          // Browsers only PUT (the upload URL); downloads are redirects.
          allowedMethods: [s3.HttpMethods.PUT],
          allowedOrigins: [...settings.webOrigins],
          allowedHeaders: ['content-type', 'if-none-match', 'x-amz-tagging'],
          maxAge: 3600,
        },
      ],
      lifecycleRules: [
        {
          id: 'old-versions-and-incomplete-uploads',
          noncurrentVersionExpiration: Duration.days(settings.noncurrentVersionDays),
          abortIncompleteMultipartUploadAfter: Duration.days(1),
        },
        {
          // AWS14: uploads signed and never confirmed (no storage.objects
          // row, nobody can read them). Confirming removes the tag. The
          // current version expires after a day and its noncurrent version
          // a day later, so the file is gone in about two days.
          id: 'unconfirmed-uploads',
          tagFilters: { [PENDING_UPLOAD_TAG.key]: PENDING_UPLOAD_TAG.value },
          expiration: Duration.days(PENDING_UPLOAD_DAYS),
          noncurrentVersionExpiration: Duration.days(PENDING_UPLOAD_DAYS),
        },
      ],
      // Documents of companies: never deleted with the stack.
      removalPolicy: RemovalPolicy.RETAIN,
    });

    this.dataApiSecret = new secretsmanager.Secret(this, 'DataApiSecret', {
      description:
        'Data API of the storage signer: dataApiUrl, anonKey and serviceRoleKey (AWS6), or dataBackend aws (AWS13). Filled in by hand.',
      // A placeholder the signer rejects (empty URL): it answers 503 until
      // Mateo stores the real values. No key is ever in the template. AWS14:
      // in staging it starts as { "dataBackend": "aws" }, which holds no key
      // (the signer signs a service token in KMS); the generated value is an
      // unused filler that Secrets Manager requires.
      generateSecretString: settings.awsDataBackendByDefault
        ? {
            secretStringTemplate: JSON.stringify({ dataBackend: 'aws' }),
            generateStringKey: 'unused',
            excludePunctuation: true,
          }
        : {
            secretStringTemplate: JSON.stringify({ dataApiUrl: '', anonKey: '' }),
            generateStringKey: 'serviceRoleKey',
            excludePunctuation: true,
          },
      removalPolicy: production ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });
    Validations.of(this.dataApiSecret).acknowledge({
      id: 'AwsSolutions-SMG4',
      reason:
        'The values are keys issued by the data API (Supabase today, PostgREST in AWS8); they are rotated there and stored here by hand. Secrets Manager cannot rotate them.',
    });

    // AWS15: CloudFront adds this value to every request it forwards to the
    // signer (api-stack.ts); the signer refuses requests without it, so the
    // only way in is CloudFront and AWS WAF. Generated; nobody needs it.
    this.originSecret = new secretsmanager.Secret(this, 'SignerOriginSecret', {
      description:
        'Shared by the data API CloudFront distribution and the storage signer URL: requests without it are refused (AWS15). Generated.',
      generateSecretString: {
        secretStringTemplate: JSON.stringify({}),
        generateStringKey: ORIGIN_SECRET_NAME,
        passwordLength: 48,
        excludePunctuation: true,
        includeSpace: false,
      },
      removalPolicy: production ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });
    Validations.of(this.originSecret).acknowledge({
      id: 'AwsSolutions-SMG4',
      reason:
        'CloudFormation copies the value into the distribution origin headers when the API stack deploys; a rotation would break the signer until that redeploy. Rotating both together is a follow-up of AWS15.',
    });

    const logGroup = new logs.LogGroup(this, 'SignerLogs', {
      retention: settings.logRetention,
      removalPolicy: production ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });

    const role = new iam.Role(this, 'SignerRole', {
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
      description:
        'Storage signer: put and get objects of the five file folders, read its secret (AWS6)',
    });
    logGroup.grantWrite(role);
    this.dataApiSecret.grantRead(role);
    this.originSecret.grantRead(role);
    // AWS13: confirm signs a service token for PostgREST on AWS.
    const serviceTokenKeyArn = grantServiceTokenSigning(role);
    const folders = BUCKETS.map((bucket) => this.bucket.arnForObjects(`${bucket}/*`));
    // A presigned upload runs with this role: refused unless it carries
    // If-None-Match and the pending tag (grantFileFolder).
    grantFileFolder(role, folders, { write: true });
    const filesId = this.getLogicalId(this.bucket.node.defaultChild as s3.CfnBucket);
    Validations.of(role).acknowledge(
      ...BUCKETS.map((bucket) => ({
        id: `AwsSolutions::AwsSolutions-IAM5[Resource::<${filesId}.Arn>/${bucket}/*]`,
        reason:
          'Object keys are random file names inside this folder of the files bucket; a policy cannot list them. Postgres authorizes each object (storage_object_access) before anything is signed.',
      })),
    );

    this.signer = new nodejs.NodejsFunction(this, 'Signer', {
      description: 'Signs S3 URLs for files after Postgres authorizes the user (AWS6)',
      entry: join(FUNCTIONS_DIR, 'storage-signer', 'handler.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_26_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 256,
      timeout: Duration.seconds(10),
      role,
      logGroup,
      loggingFormat: lambda.LoggingFormat.TEXT,
      environment: {
        FILES_BUCKET: this.bucket.bucketName,
        DATA_API_SECRET_ARN: this.dataApiSecret.secretArn,
        ORIGIN_SECRET_ARN: this.originSecret.secretArn,
        // AWS13: used only when the secret says { "dataBackend": "aws" }.
        DATA_URL_PARAMETER: grantDataUrlRead(role),
        SERVICE_TOKEN_KEY_ARN: serviceTokenKeyArn,
        NODE_OPTIONS: '--enable-source-maps',
      },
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

    reserveConcurrency(this.signer, 'storage-signer', config.stage);

    // No IAM auth on the URL: browsers and the app call it with the user's
    // session token, which PostgREST verifies for every request. AWS15: they
    // call it through the data API's CloudFront distribution and AWS WAF
    // (`<DATA_URL>/functions/v1/storage-signer`); a direct call has no origin
    // secret and gets 403.
    this.signerUrl = this.signer.addFunctionUrl({
      authType: lambda.FunctionUrlAuthType.NONE,
      cors: {
        allowedOrigins: [...settings.webOrigins],
        allowedMethods: [lambda.HttpMethod.POST],
        allowedHeaders: ['authorization', 'content-type'],
        maxAge: Duration.hours(1),
      },
    });

    const parameters: [keyof typeof STORAGE_PARAMETERS, string, string][] = [
      ['bucketName', this.bucket.bucketName, 'S3 bucket of the files (AWS6)'],
      ['signerUrl', this.signerUrl.url, 'Function URL of the storage signer (AWS6)'],
      [
        'dataApiSecretArn',
        this.dataApiSecret.secretArn,
        'Secret with the data API of the storage signer (AWS6)',
      ],
      [
        'originSecretArn',
        this.originSecret.secretArn,
        'Secret that CloudFront sends to the storage signer (AWS15)',
      ],
    ];
    for (const [key, value, description] of parameters) {
      new ssm.StringParameter(this, `Param${key[0]?.toUpperCase()}${key.slice(1)}`, {
        parameterName: STORAGE_PARAMETERS[key],
        stringValue: value,
        description,
      });
    }
    new CfnOutput(this, 'SignerUrl', {
      value: this.signerUrl.url,
      description:
        'Function URL of the storage signer, the origin of <DATA_URL>/functions/v1/storage-signer (AWS15), which is the STORAGE_SIGNER_URL of the web and the app',
    });
  }
}

/** The id of the storage stack, for stacks that read its SSM parameters. */
export const STORAGE_STACK_ID = 'TransportStorage';

export const storageStacks: StackFactory = (scope, { config, env }) => {
  const stack = new StorageStack(scope, STORAGE_STACK_ID, {
    env,
    config,
    settings: STORAGE_SETTINGS[config.stage],
    terminationProtection: config.stage === 'production',
    description:
      'Transport files: private S3 bucket and the signer of URLs authorized by Postgres (AWS6)',
  });
  // AWS13: reads the signing key from its SSM parameter at deploy time.
  dependOnStacks(scope, stack, [SERVICE_TOKEN_STACK_ID]);
  return stack;
};
