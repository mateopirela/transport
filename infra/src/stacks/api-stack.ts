import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Aspects,
  CfnOutput,
  CustomResource,
  Duration,
  Fn,
  RemovalPolicy,
  SecretValue,
  Stack,
  type StackProps,
  Validations,
} from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import { Platform } from 'aws-cdk-lib/aws-ecr-assets';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction, OutputFormat } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type * as wafv2 from 'aws-cdk-lib/aws-wafv2';
import * as cr from 'aws-cdk-lib/custom-resources';
import type { Construct } from 'constructs';
import type { Stage, StageConfig } from '../config.js';
import { AUTH_PARAMETERS } from './auth-stack.js';
import {
  AUTHENTICATOR_USERNAME,
  DATABASE_NAME,
  DATABASE_PARAMETERS,
  DATABASE_PORT,
} from './database-stack.js';
import { ORIGIN_SECRET_HEADER, ORIGIN_SECRET_NAME } from '../../functions/edge/origin.ts';
import {
  createWebAcl,
  EDGE_PROTECTION_SETTINGS,
  FUNCTION_ROUTES,
  FUNCTIONS_PATH,
  functionUrlDomain,
  VIEWER_IP_FUNCTION,
} from './edge-protection.js';
import type { NetworkStack } from './network-stack.js';
import { SERVICE_TOKEN_PARAMETERS, SERVICE_TOKEN_STACK_ID } from './service-token-stack.js';
import type { StackFactory } from './types.js';
import { SERVICE_TOKEN_AUDIENCE } from '../../functions/service-token/token.ts';

/**
 * What changes between staging and production for the data API (AWS8). It
 * lives here and not in config.ts so the AWS blocks never edit the same lines.
 */
export interface ApiSettings {
  /** PostgREST tasks; production keeps one per Availability Zone. */
  readonly desiredCount: number;
  readonly cpu: number;
  readonly memoryLimitMiB: number;
  readonly logRetention: logs.RetentionDays;
  /** Load balancer deletion protection. */
  readonly deletionProtection: boolean;
}

export const API_SETTINGS: Record<Stage, ApiSettings> = {
  staging: {
    desiredCount: 1,
    cpu: 256,
    memoryLimitMiB: 512,
    logRetention: logs.RetentionDays.ONE_MONTH,
    deletionProtection: false,
  },
  production: {
    desiredCount: 2,
    cpu: 512,
    memoryLimitMiB: 1024,
    logRetention: logs.RetentionDays.ONE_YEAR,
    deletionProtection: true,
  },
};

/** SSM parameters where the apps' configuration and later blocks find the API. */
export const API_PARAMETERS = {
  /** Base URL for supabase-js (`<url>/rest/v1/...`), the DATA_URL of the apps. */
  url: '/transport/api/url',
} as const;

export const API_STACK_ID = 'TransportApi';
export const POSTGREST_PORT = 3000;
/** PostgREST's admin server: /live for the load balancer health check. */
export const POSTGREST_ADMIN_PORT = 3001;
const ALB_PORT = 80;

/**
 * PostgREST configuration (https://docs.postgrest.org, v16): the same API
 * Supabase serves today, behind the Cognito token.
 */
export const POSTGREST_ENVIRONMENT = {
  // Connection: libpq reads the PG* variables; the password comes from
  // Secrets Manager. TLS is verified against the RDS authorities.
  PGPORT: String(DATABASE_PORT),
  PGDATABASE: DATABASE_NAME,
  PGUSER: AUTHENTICATOR_USERNAME,
  PGSSLMODE: 'verify-full',
  PGSSLROOTCERT: '/etc/ssl/rds/global-bundle.pem',
  PGAPPNAME: 'postgrest',
  PGRST_DB_URI: 'postgresql://',
  // What Supabase exposes (supabase/config.toml [api]); graphql_public does
  // not exist without Supabase.
  PGRST_DB_SCHEMAS: 'public',
  PGRST_DB_EXTRA_SEARCH_PATH: 'public,extensions',
  PGRST_DB_MAX_ROWS: '1000',
  PGRST_DB_ANON_ROLE: 'anon',
  // The pre token trigger (AWS7) puts `role` in the access token.
  PGRST_JWT_ROLE_CLAIM_KEY: '$.role',
  // AWS13: a token with an `aud` claim must name this API. Service tokens
  // always carry it (auth.check_request() refuses one without it); Cognito
  // access tokens carry none, and ID tokens (aud = app client) are refused.
  PGRST_JWT_AUD: SERVICE_TOKEN_AUDIENCE,
  // Only access tokens of this platform (infra/postgres/compat/07_postgrest.sql).
  PGRST_DB_PRE_REQUEST: 'auth.check_request',
  // No LISTEN connection held open, and idle connections close after 30 s,
  // so the staging writer can pause (Aurora Serverless v2 at 0 ACU). The
  // schema cache reloads when deploy-aws.yml restarts the service after the
  // migrations.
  PGRST_DB_CHANNEL_ENABLED: 'false',
  PGRST_DB_POOL: '10',
  PGRST_DB_POOL_MAX_IDLETIME: '30',
  // The schema is not published: supabase-js does not need it.
  PGRST_OPENAPI_MODE: 'disabled',
  PGRST_SERVER_PORT: String(POSTGREST_PORT),
  PGRST_ADMIN_SERVER_PORT: String(POSTGREST_ADMIN_PORT),
  // Errors only: request lines (with their filters) are not logged unless
  // they fail, and tokens never are.
  PGRST_LOG_LEVEL: 'error',
} as const;

/**
 * Viewer request function of the distribution: supabase-js calls
 * `<url>/rest/v1/<table>`, PostgREST serves `/<table>`. Anything outside
 * /rest/v1 never reaches the origin.
 */
export const REST_PATH_FUNCTION = `function handler(event) {
  var request = event.request;
  var uri = request.uri;
  if (uri === '/rest/v1' || uri === '/rest/v1/') {
    request.uri = '/';
    return request;
  }
  if (uri.indexOf('/rest/v1/') === 0) {
    request.uri = uri.substring(8);
    return request;
  }
  return { statusCode: 404, statusDescription: 'Not Found' };
}`;

const HERE = fileURLToPath(new URL('.', import.meta.url));
const LAMBDA_DIR = join(HERE, '..', 'lambda', 'api');
const POSTGREST_DIR = join(HERE, '..', '..', 'postgrest');

export interface ApiStackProps extends StackProps {
  readonly config: StageConfig;
  readonly settings: ApiSettings;
  readonly network: NetworkStack;
}

/**
 * The data API on AWS (AWS8, docs/plan-aws.md §3): PostgREST, the server
 * Supabase runs today, so supabase-js keeps calling tables and RPCs and the
 * authorization stays in Postgres (RLS and RPCs).
 *
 *   viewer --HTTPS--> CloudFront --VPC origin--> internal ALB --> PostgREST
 *   (ECS Fargate, isolated subnets) --TLS--> Aurora (AWS5) as `authenticator`
 *
 *   - CloudFront gives the TLS endpoint (there is no own domain yet, so no
 *     certificate for the load balancer) and reaches the load balancer
 *     through a VPC origin: the load balancer is internal and accepts only
 *     CloudFront's service-managed security group.
 *   - PostgREST verifies each token against the JWKS of the Cognito user
 *     pool (AWS7), kept in a secret by a custom resource, and switches to
 *     the role of its `role` claim (anon without token). Before every
 *     request it runs auth.check_request(), which refuses anything that is
 *     not an access token of the platform.
 *   - It connects as `authenticator`, whose password lives in Secrets
 *     Manager (database-stack.ts) and is set by the migration task.
 *
 * Production users stay on Supabase until the cutover (D60): the apps use
 * this API only with DATA_BACKEND=aws.
 */
export class ApiStack extends Stack {
  readonly cluster: ecs.Cluster;
  readonly service: ecs.FargateService;
  readonly loadBalancer: elbv2.ApplicationLoadBalancer;
  readonly distribution: cloudfront.Distribution;
  /** AWS15: AWS WAF in front of the distribution. */
  readonly webAcl: wafv2.CfnWebACL;
  readonly jwksSecret: secretsmanager.Secret;
  readonly taskSecurityGroup: ec2.SecurityGroup;

  constructor(scope: Construct, id: string, props: ApiStackProps) {
    super(scope, id, props);
    const { config, settings, network } = props;
    const { vpc } = network;
    const isolated: ec2.SubnetSelection = { subnetType: ec2.SubnetType.PRIVATE_ISOLATED };
    const removalPolicy =
      config.stage === 'production' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;

    // What AWS5 and AWS7 publish in SSM (resolved at deploy time).
    const param = (name: string) => ssm.StringParameter.valueForStringParameter(this, name);
    const databaseHost = param(DATABASE_PARAMETERS.endpoint);
    const databaseSecurityGroupId = param(DATABASE_PARAMETERS.securityGroupId);
    const authenticatorSecret = secretsmanager.Secret.fromSecretCompleteArn(
      this,
      'AuthenticatorSecret',
      param(DATABASE_PARAMETERS.authenticatorSecretArn),
    );
    const issuer = param(AUTH_PARAMETERS.issuer);
    // AWS13: the KMS keys of the service credential, trusted next to Cognito's.
    const serviceKeyArns = param(SERVICE_TOKEN_PARAMETERS.verifyKeyArns);

    // -----------------------------------------------------------------
    // JWKS of the user pool
    // -----------------------------------------------------------------

    this.jwksSecret = new secretsmanager.Secret(this, 'JwksSecret', {
      description:
        'Public keys (JWKS) of the Cognito user pool and of the service token keys, the PGRST_JWT_SECRET of PostgREST (AWS8, AWS13). Written by the JwksSync custom resource.',
      // Placeholder until the custom resource writes the real keys. It is not
      // a valid key, so PostgREST accepts no token until then.
      generateSecretString: {
        secretStringTemplate: JSON.stringify({ keys: [] }),
        generateStringKey: 'placeholder',
        excludePunctuation: true,
      },
      removalPolicy,
    });

    const jwksLogs = new logs.LogGroup(this, 'JwksSyncLogs', {
      retention: settings.logRetention,
      removalPolicy,
    });
    const jwksRole = new iam.Role(this, 'JwksSyncRole', {
      description: 'Execution role of the JWKS sync custom resource (AWS8)',
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
    });
    jwksLogs.grantWrite(jwksRole);
    this.jwksSecret.grantWrite(jwksRole);
    jwksRole.addToPolicy(
      new iam.PolicyStatement({
        sid: 'ReadServiceTokenPublicKeys',
        actions: ['kms:GetPublicKey'],
        resources: Fn.split(',', serviceKeyArns),
      }),
    );
    const jwksFunction = new NodejsFunction(this, 'JwksSync', {
      entry: join(LAMBDA_DIR, 'jwks-sync.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_26_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 256,
      timeout: Duration.seconds(30),
      description:
        'Copies the JWKS of the Cognito user pool and the service token keys into the PostgREST secret (AWS8, AWS13)',
      role: jwksRole,
      logGroup: jwksLogs,
      bundling: {
        format: OutputFormat.ESM,
        target: 'node26',
        minify: true,
        sourceMap: false,
        externalModules: ['@aws-sdk/*'],
      },
    });
    const jwksSync = new CustomResource(this, 'JwksSyncResource', {
      serviceToken: jwksFunction.functionArn,
      resourceType: 'Custom::CognitoJwks',
      properties: {
        Issuer: issuer,
        SecretArn: this.jwksSecret.secretArn,
        ServiceKeyArns: serviceKeyArns,
      },
    });
    jwksSync.node.addDependency(jwksRole);

    // -----------------------------------------------------------------
    // PostgREST on Fargate
    // -----------------------------------------------------------------

    this.taskSecurityGroup = new ec2.SecurityGroup(this, 'TaskSecurityGroup', {
      vpc,
      description:
        'PostgREST tasks: from the load balancer only; to the database and AWS endpoints',
      // The isolated subnets have no route to the internet: outbound traffic
      // can only reach the VPC endpoints, the S3 gateway and the database.
      allowAllOutbound: true,
    });
    // The database accepts PostgREST (its security group belongs to AWS5).
    new ec2.CfnSecurityGroupIngress(this, 'DatabaseFromPostgrest', {
      groupId: databaseSecurityGroupId,
      ipProtocol: 'tcp',
      fromPort: DATABASE_PORT,
      toPort: DATABASE_PORT,
      sourceSecurityGroupId: this.taskSecurityGroup.securityGroupId,
      description: 'PostgREST (AWS8)',
    });

    this.cluster = new ecs.Cluster(this, 'Cluster', {
      vpc,
      containerInsightsV2: ecs.ContainerInsights.ENABLED,
    });

    const taskLogs = new logs.LogGroup(this, 'PostgrestLogs', {
      retention: settings.logRetention,
      removalPolicy,
    });

    const taskDefinition = new ecs.FargateTaskDefinition(this, 'PostgrestTask', {
      cpu: settings.cpu,
      memoryLimitMiB: settings.memoryLimitMiB,
      runtimePlatform: {
        cpuArchitecture: ecs.CpuArchitecture.X86_64,
        operatingSystemFamily: ecs.OperatingSystemFamily.LINUX,
      },
    });
    taskDefinition.addContainer('postgrest', {
      image: ecs.ContainerImage.fromAsset(POSTGREST_DIR, { platform: Platform.LINUX_AMD64 }),
      essential: true,
      readonlyRootFilesystem: true,
      user: '1000',
      portMappings: [
        { containerPort: POSTGREST_PORT, name: 'api' },
        { containerPort: POSTGREST_ADMIN_PORT, name: 'admin' },
      ],
      logging: ecs.LogDrivers.awsLogs({ logGroup: taskLogs, streamPrefix: 'postgrest' }),
      environment: { ...POSTGREST_ENVIRONMENT, PGHOST: databaseHost },
      secrets: {
        PGPASSWORD: ecs.Secret.fromSecretsManager(authenticatorSecret, 'password'),
        PGRST_JWT_SECRET: ecs.Secret.fromSecretsManager(this.jwksSecret),
      },
    });

    this.service = new ecs.FargateService(this, 'Service', {
      cluster: this.cluster,
      taskDefinition,
      desiredCount: settings.desiredCount,
      vpcSubnets: isolated,
      securityGroups: [this.taskSecurityGroup],
      assignPublicIp: false,
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      circuitBreaker: { enable: true, rollback: true },
      enableExecuteCommand: false,
      healthCheckGracePeriod: Duration.seconds(60),
    });
    // The keys are in the secret before the first task reads it.
    this.service.node.addDependency(jwksSync);

    // -----------------------------------------------------------------
    // Internal load balancer
    // -----------------------------------------------------------------

    const albSecurityGroup = new ec2.SecurityGroup(this, 'LoadBalancerSecurityGroup', {
      vpc,
      description: 'Internal load balancer of PostgREST: from the CloudFront VPC origin only',
      allowAllOutbound: false,
    });
    this.loadBalancer = new elbv2.ApplicationLoadBalancer(this, 'LoadBalancer', {
      vpc,
      vpcSubnets: isolated,
      internetFacing: false,
      securityGroup: albSecurityGroup,
      dropInvalidHeaderFields: true,
      deletionProtection: settings.deletionProtection,
      idleTimeout: Duration.seconds(60),
    });
    const targetGroup = new elbv2.ApplicationTargetGroup(this, 'Targets', {
      vpc,
      port: POSTGREST_PORT,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targetType: elbv2.TargetType.IP,
      deregistrationDelay: Duration.seconds(30),
      // /live answers while the process runs, without touching the database:
      // a paused staging writer never makes the task unhealthy.
      healthCheck: {
        path: '/live',
        port: String(POSTGREST_ADMIN_PORT),
        healthyHttpCodes: '200',
        interval: Duration.seconds(30),
        healthyThresholdCount: 2,
        unhealthyThresholdCount: 3,
      },
    });
    this.service.attachToApplicationTargetGroup(targetGroup);
    this.taskSecurityGroup.addIngressRule(
      albSecurityGroup,
      ec2.Port.tcp(POSTGREST_PORT),
      'API from the load balancer',
    );
    this.taskSecurityGroup.addIngressRule(
      albSecurityGroup,
      ec2.Port.tcp(POSTGREST_ADMIN_PORT),
      'Health check from the load balancer',
    );
    albSecurityGroup.addEgressRule(this.taskSecurityGroup, ec2.Port.tcp(POSTGREST_PORT), 'API');
    albSecurityGroup.addEgressRule(
      this.taskSecurityGroup,
      ec2.Port.tcp(POSTGREST_ADMIN_PORT),
      'Health check',
    );
    this.loadBalancer.addListener('Http', {
      port: ALB_PORT,
      protocol: elbv2.ApplicationProtocol.HTTP,
      open: false,
      defaultTargetGroups: [targetGroup],
    });

    // -----------------------------------------------------------------
    // CloudFront: TLS and the /rest/v1 path of supabase-js
    // -----------------------------------------------------------------

    const restPath = new cloudfront.Function(this, 'RestPath', {
      code: cloudfront.FunctionCode.fromInline(REST_PATH_FUNCTION),
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      comment: 'Maps /rest/v1/* of supabase-js to PostgREST (AWS8)',
    });

    // AWS15: AWS WAF (rate limits and managed rules, edge-protection.ts).
    this.webAcl = createWebAcl(
      this,
      'WebAcl',
      config.stage,
      EDGE_PROTECTION_SETTINGS[config.stage],
    );

    // AWS15: `/functions/v1/<name>` of supabase-js to each function URL
    // (AWS9 and the storage signer of AWS6). The URLs come from SSM; each
    // origin gets the secret its function checks (infra/functions/edge/origin.ts),
    // resolved by CloudFormation from Secrets Manager at deploy time (a
    // dynamic reference: the value is never in the template).
    const viewerIp = new cloudfront.Function(this, 'ViewerIp', {
      code: cloudfront.FunctionCode.fromInline(VIEWER_IP_FUNCTION),
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      comment: 'Passes the viewer address to the Lambda functions (AWS15)',
    });
    const functionBehaviors: Record<string, cloudfront.BehaviorOptions> = {};
    for (const route of FUNCTION_ROUTES) {
      const originSecretArn = param(route.originSecretParameter);
      functionBehaviors[`${FUNCTIONS_PATH}${route.name}`] = {
        origin: new origins.HttpOrigin(functionUrlDomain(param(route.urlParameter)), {
          protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
          originSslProtocols: [cloudfront.OriginSslPolicy.TLS_V1_2],
          readTimeout: Duration.seconds(route.readTimeoutSeconds),
          customHeaders: {
            [ORIGIN_SECRET_HEADER]: SecretValue.secretsManager(originSecretArn, {
              jsonField: ORIGIN_SECRET_NAME,
            }).unsafeUnwrap(),
          },
        }),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        // A function URL needs its own Host header (CloudFront Developer
        // Guide, managed origin request policies).
        originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        compress: true,
        functionAssociations: [
          { function: viewerIp, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST },
        ],
      };
    }

    this.distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: `Transport data API, PostgREST and functions (AWS8, AWS15, ${config.stage})`,
      webAclId: this.webAcl.attrArn,
      additionalBehaviors: functionBehaviors,
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      defaultBehavior: {
        origin: origins.VpcOrigin.withApplicationLoadBalancer(this.loadBalancer, {
          protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY,
          httpPort: ALB_PORT,
          readTimeout: Duration.seconds(30),
        }),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
        // Every answer depends on the user's token: nothing is cached, and
        // all headers (Authorization, Prefer, Range…) reach PostgREST.
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        compress: true,
        functionAssociations: [
          { function: restPath, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST },
        ],
      },
    });

    // The VPC origin's service-managed security group exists once the
    // distribution does; the load balancer accepts only that group.
    const vpcOriginGroup = new cr.AwsCustomResource(this, 'VpcOriginSecurityGroup', {
      onCreate: describeVpcOriginGroup(vpc.vpcId),
      onUpdate: describeVpcOriginGroup(vpc.vpcId),
      policy: cr.AwsCustomResourcePolicy.fromStatements([
        new iam.PolicyStatement({
          actions: ['ec2:DescribeSecurityGroups'],
          // Describe actions name no resource (Service Authorization Reference).
          resources: ['*'],
        }),
      ]),
      installLatestAwsSdk: false,
    });
    vpcOriginGroup.node.addDependency(this.distribution);
    new ec2.CfnSecurityGroupIngress(this, 'LoadBalancerFromCloudFront', {
      groupId: albSecurityGroup.securityGroupId,
      ipProtocol: 'tcp',
      fromPort: ALB_PORT,
      toPort: ALB_PORT,
      sourceSecurityGroupId: vpcOriginGroup.getResponseField('SecurityGroups.0.GroupId'),
      description: 'CloudFront VPC origin (CloudFront-VPCOrigins-Service-SG)',
    });

    // -----------------------------------------------------------------
    // What the apps and deploy-aws.yml need
    // -----------------------------------------------------------------

    const url = `https://${this.distribution.distributionDomainName}`;
    new ssm.StringParameter(this, 'ParameterUrl', {
      parameterName: API_PARAMETERS.url,
      stringValue: url,
      description: 'Transport data API (AWS8): base URL for supabase-js (DATA_URL)',
    });
    new CfnOutput(this, 'ApiUrl', { value: url });
    new CfnOutput(this, 'ClusterName', { value: this.cluster.clusterName });
    new CfnOutput(this, 'ServiceName', { value: this.service.serviceName });

    this.acknowledgeChecks(taskDefinition, jwksFunction);
  }

  private acknowledgeChecks(
    taskDefinition: ecs.FargateTaskDefinition,
    jwksFunction: NodejsFunction,
  ): void {
    Validations.of(taskDefinition).acknowledge(
      {
        id: 'AwsSolutions::AwsSolutions-ECS2',
        reason:
          'The environment holds only PostgREST settings and the connection settings (host, port, database, user, TLS mode and CA path), none of them secret. The password and the JWKS are injected from Secrets Manager.',
      },
      {
        id: 'AwsSolutions::AwsSolutions-IAM5[Resource::*]',
        reason:
          'CDK grants the execution role ecr:GetAuthorizationToken, which only exists with Resource "*". Every other action is scoped to the image repository, the log group and the two secrets.',
      },
    );
    Validations.of(this.jwksSecret).acknowledge({
      id: 'AwsSolutions::AwsSolutions-SMG4',
      reason:
        'It holds public keys only: those of the Cognito user pool, issued by Cognito, and those of the KMS service token keys (AWS13), rotated through SERVICE_TOKEN_KEYS. The custom resource copies them again when the pool or the key list changes.',
    });
    Validations.of(this.loadBalancer).acknowledge({
      id: 'AwsSolutions::AwsSolutions-ELB2',
      reason:
        'Request URLs carry the filters of supabase-js (ids, phones, emails as eq. values), personal data that is not kept in access logs. PostgREST logs its errors to CloudWatch and the load balancer and CloudFront publish metrics.',
    });
    Validations.of(this.distribution).acknowledge(
      {
        id: 'AwsSolutions::AwsSolutions-CFR1',
        reason:
          'No geographic restriction: operators may travel or roam, and Supabase serves the same API without one today. Every request needs a valid Cognito token beyond anon grants.',
      },
      {
        id: 'AwsSolutions::AwsSolutions-CFR3',
        reason:
          'Request URLs carry personal data in the filters of supabase-js, so they are not kept in access logs. CloudFront publishes request and error metrics.',
      },
      {
        id: 'AwsSolutions::AwsSolutions-CFR4',
        reason:
          'There is no own domain yet (docs/plan-aws.md §5), so the distribution uses the default CloudFront certificate, whose minimum TLS version cannot be set. The own domain brings an ACM certificate with TLSv1.2_2021.',
      },
    );
    Validations.of(jwksFunction).acknowledge({
      id: 'AwsSolutions::AwsSolutions-L1',
      reason: 'Node.js 26, the newest Lambda runtime cdk-nag accepts (same as AWS6 and AWS7).',
    });
    // AwsCustomResource runs on one function per stack, under this fixed id.
    const sdkFunction = this.node.tryFindChild('AWS679f53fac002430cb0da5b7982bd2287');
    if (!sdkFunction) throw new Error('AwsCustomResource function not found');
    Validations.of(sdkFunction).acknowledge(
      {
        id: 'AwsSolutions::AwsSolutions-IAM4[Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole]',
        reason:
          'AWSLambdaBasicExecutionRole only lets the function write its own CloudWatch logs; CDK attaches it to the custom resource function.',
      },
      {
        id: 'AwsSolutions::AwsSolutions-L1',
        reason: 'The custom resource function uses the runtime CDK pins for AwsCustomResource.',
      },
    );
    const vpcOriginGroup = this.node.tryFindChild('VpcOriginSecurityGroup');
    if (vpcOriginGroup) {
      Validations.of(vpcOriginGroup).acknowledge({
        id: 'AwsSolutions::AwsSolutions-IAM5[Resource::*]',
        reason:
          'Only ec2:DescribeSecurityGroups, which names no resource, to find the security group CloudFront creates for the VPC origin.',
      });
    }
  }
}

function describeVpcOriginGroup(vpcId: string): cr.AwsSdkCall {
  return {
    service: 'EC2',
    action: 'DescribeSecurityGroups',
    parameters: {
      Filters: [
        { Name: 'vpc-id', Values: [vpcId] },
        { Name: 'group-name', Values: ['CloudFront-VPCOrigins-Service-SG'] },
      ],
    },
    outputPaths: ['SecurityGroups.0.GroupId'],
    physicalResourceId: cr.PhysicalResourceId.of('CloudFront-VPCOrigins-Service-SG'),
  };
}

/** Stacks whose SSM parameters this one reads: they deploy first. */
const UPSTREAM_STACKS = [
  'TransportDatabase',
  'TransportAuth',
  // AWS15: the function URLs and their origin secrets.
  'TransportFunctions',
  'TransportStorage',
  // AWS13: the keys of the service credential.
  SERVICE_TOKEN_STACK_ID,
] as const;

/** AWS8 · PostgREST on Fargate. */
export const apiStacks: StackFactory = (scope, { config, env, network }) => {
  const stack = new ApiStack(scope, API_STACK_ID, {
    env,
    config,
    network,
    settings: API_SETTINGS[config.stage],
    terminationProtection: config.stage === 'production',
    description:
      'Transport data API: PostgREST on ECS Fargate behind an internal load balancer and CloudFront (AWS8)',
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
