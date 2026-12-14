import { readFileSync } from 'node:fs';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { resolveStageConfig, type Stage } from '../config.js';
import { testApp, validationViolations } from '../test-utils.js';
import {
  API_PARAMETERS,
  ApiStack,
  POSTGREST_ADMIN_PORT,
  POSTGREST_ENVIRONMENT,
  POSTGREST_PORT,
  REST_PATH_FUNCTION,
  apiStacks,
} from './api-stack.js';
import { authStacks } from './auth-stack.js';
import { databaseStacks } from './database-stack.js';
import {
  EDGE_PROTECTION_SETTINGS,
  FUNCTION_ROUTES,
  MULTIPART_FUNCTIONS,
  VIEWER_IP_FUNCTION,
} from './edge-protection.js';
import { functionsStacks } from './functions-stack.js';
import { serviceTokenStacks } from './service-token-stack.js';
import { smsStacks } from './sms-stack.js';
import { storageStacks } from './storage-stack.js';

function build(stage: Stage) {
  const app = testApp();
  const { stacks } = buildApp(app, resolveStageConfig(stage), {
    apiStacks,
    authStacks,
    databaseStacks,
    serviceTokenStacks,
    smsStacks,
  });
  const stack = stacks.find((s) => s instanceof ApiStack);
  if (!(stack instanceof ApiStack)) throw new Error('no api stack');
  return { app, stack, template: Template.fromStack(stack) };
}

interface Resource {
  Properties: Record<string, unknown>;
  DependsOn?: string[];
}
const all = (template: Template, type: string) =>
  Object.entries(template.findResources(type)) as [string, Resource][];
const only = (template: Template, type: string): Resource => {
  const found = all(template, type);
  expect(found).toHaveLength(1);
  return (found[0] as [string, Resource])[1];
};

interface Container {
  Environment: { Name: string; Value: unknown }[];
  Secrets: { Name: string; ValueFrom: unknown }[];
  ReadonlyRootFilesystem: boolean;
  User: string;
}

describe('ApiStack', () => {
  const staging = build('staging');
  const production = build('production');

  it('synthesizes with no cdk-nag findings', () => {
    for (const { app } of [staging, production]) {
      expect(() => app.synth()).not.toThrow();
      expect(validationViolations(app)).toEqual([]);
    }
  });

  it('deploys after the database and Cognito, whose SSM parameters it reads', () => {
    staging.app.synth();
    expect(staging.stack.dependencies.map((s) => s.stackName).sort()).toEqual(
      expect.arrayContaining(['TransportAuth', 'TransportDatabase', 'TransportServiceToken']),
    );
  });

  it('deploys after the stacks that publish the function URLs and their origin secrets (AWS15)', () => {
    const app = testApp();
    const { stacks } = buildApp(app, resolveStageConfig('staging'), {
      apiStacks,
      authStacks,
      databaseStacks,
      functionsStacks,
      smsStacks,
      storageStacks,
    });
    const api = stacks.find((s) => s instanceof ApiStack);
    if (!api) throw new Error('no api stack');
    app.synth();
    expect(api.dependencies.map((s) => s.stackName)).toEqual(
      expect.arrayContaining(['TransportFunctions', 'TransportStorage']),
    );
  });

  it('runs the official PostgREST image as uid 1000 with a read-only filesystem', () => {
    const task = only(staging.template, 'AWS::ECS::TaskDefinition').Properties;
    const container = (task.ContainerDefinitions as Container[])[0] as Container;
    expect(container.ReadonlyRootFilesystem).toBe(true);
    expect(container.User).toBe('1000');
  });

  it('configures PostgREST for Cognito access tokens and the authenticator role', () => {
    const task = only(staging.template, 'AWS::ECS::TaskDefinition').Properties;
    const container = (task.ContainerDefinitions as Container[])[0] as Container;
    const env = Object.fromEntries(container.Environment.map((e) => [e.Name, e.Value]));
    expect(env).toMatchObject({
      PGUSER: 'authenticator',
      PGDATABASE: 'postgres',
      PGSSLMODE: 'verify-full',
      PGSSLROOTCERT: '/etc/ssl/rds/global-bundle.pem',
      PGRST_DB_ANON_ROLE: 'anon',
      PGRST_DB_SCHEMAS: 'public',
      PGRST_JWT_ROLE_CLAIM_KEY: '$.role',
      PGRST_JWT_AUD: 'transport-postgrest',
      PGRST_DB_PRE_REQUEST: 'auth.check_request',
      PGRST_OPENAPI_MODE: 'disabled',
      PGRST_DB_CHANNEL_ENABLED: 'false',
      PGRST_DB_MAX_ROWS: '1000',
      PGRST_ADMIN_SERVER_PORT: String(POSTGREST_ADMIN_PORT),
    });
    // Neither the password nor the keys are plain variables.
    expect(Object.keys(env)).not.toContain('PGPASSWORD');
    expect(Object.keys(env)).not.toContain('PGRST_JWT_SECRET');
    expect(JSON.stringify(env)).not.toMatch(/password=|:\/\/[^@]*@/u);
    expect(container.Secrets.map((s) => s.Name).sort()).toEqual(['PGPASSWORD', 'PGRST_JWT_SECRET']);
  });

  it('keeps the tasks in the isolated subnets, without public IPs, rolling back failed deployments', () => {
    for (const [{ template }, count] of [
      [staging, 1],
      [production, 2],
    ] as const) {
      template.hasResourceProperties('AWS::ECS::Service', {
        LaunchType: 'FARGATE',
        DesiredCount: count,
        NetworkConfiguration: {
          AwsvpcConfiguration: Match.objectLike({ AssignPublicIp: 'DISABLED' }),
        },
        DeploymentConfiguration: Match.objectLike({
          DeploymentCircuitBreaker: { Enable: true, Rollback: true },
          MinimumHealthyPercent: 100,
        }),
        EnableExecuteCommand: false,
      });
    }
  });

  it('puts an internal load balancer behind CloudFront only', () => {
    staging.template.hasResourceProperties('AWS::ElasticLoadBalancingV2::LoadBalancer', {
      Scheme: 'internal',
      LoadBalancerAttributes: Match.arrayWith([
        { Key: 'routing.http.drop_invalid_header_fields.enabled', Value: 'true' },
      ]),
    });
    // The only way in: CloudFront's VPC origin security group, on port 80.
    const albGroups = all(staging.template, 'AWS::EC2::SecurityGroup').filter(([id]) =>
      id.startsWith('LoadBalancerSecurityGroup'),
    );
    expect(albGroups).toHaveLength(1);
    const [albGroupId, albGroup] = albGroups[0] as [string, Resource];
    expect(albGroup.Properties.SecurityGroupIngress).toBeUndefined();
    const ingress = all(staging.template, 'AWS::EC2::SecurityGroupIngress')
      .map(([, r]) => r.Properties)
      .filter((p) => JSON.stringify(p.GroupId).includes(albGroupId));
    expect(ingress).toHaveLength(1);
    expect(ingress[0]).toMatchObject({
      IpProtocol: 'tcp',
      FromPort: 80,
      ToPort: 80,
      SourceSecurityGroupId: {
        'Fn::GetAtt': [
          expect.stringMatching(/^VpcOriginSecurityGroup/),
          'SecurityGroups.0.GroupId',
        ],
      },
    });
    for (const p of all(staging.template, 'AWS::EC2::SecurityGroupIngress').map(
      ([, r]) => r.Properties,
    )) {
      expect(p).not.toHaveProperty('CidrIp');
      expect(p).not.toHaveProperty('CidrIpv6');
    }
    staging.template.hasResourceProperties('AWS::ElasticLoadBalancingV2::TargetGroup', {
      Port: POSTGREST_PORT,
      TargetType: 'ip',
      HealthCheckPath: '/live',
      HealthCheckPort: String(POSTGREST_ADMIN_PORT),
    });
  });

  it('lets PostgREST reach the database of AWS5 on 5432', () => {
    staging.template.hasResourceProperties('AWS::EC2::SecurityGroupIngress', {
      IpProtocol: 'tcp',
      FromPort: 5432,
      ToPort: 5432,
      GroupId: { Ref: Match.stringLikeRegexp('^SsmParameterValue.*database.*security') },
      SourceSecurityGroupId: {
        'Fn::GetAtt': [Match.stringLikeRegexp('^TaskSecurityGroup'), 'GroupId'],
      },
    });
  });

  it('serves HTTPS only through CloudFront, never caching an answer', () => {
    staging.template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        DefaultCacheBehavior: Match.objectLike({
          ViewerProtocolPolicy: 'https-only',
          // Managed CachingDisabled and AllViewerExceptHostHeader.
          CachePolicyId: '4135ea2d-6df8-44a3-9df3-4b5a84be39ad',
          OriginRequestPolicyId: 'b689b0a8-53d0-40ab-baf2-68738e2966ac',
          AllowedMethods: ['GET', 'HEAD', 'OPTIONS', 'PUT', 'PATCH', 'POST', 'DELETE'],
          FunctionAssociations: [Match.objectLike({ EventType: 'viewer-request' })],
        }),
      }),
    });
    staging.template.resourceCountIs('AWS::CloudFront::VpcOrigin', 1);
  });

  it('maps /rest/v1 of supabase-js to PostgREST and nothing else', () => {
    const handler = new Function(`${REST_PATH_FUNCTION}; return handler;`)() as (event: {
      request: { uri: string };
    }) => { uri?: string; statusCode?: number };
    const run = (uri: string) => handler({ request: { uri } });
    expect(run('/rest/v1/profiles')).toMatchObject({ uri: '/profiles' });
    expect(run('/rest/v1/rpc/account_phone_status')).toMatchObject({
      uri: '/rpc/account_phone_status',
    });
    expect(run('/rest/v1')).toMatchObject({ uri: '/' });
    expect(run('/rest/v1/')).toMatchObject({ uri: '/' });
    expect(run('/profiles')).toMatchObject({ statusCode: 404 });
    expect(run('/rest/v10/profiles')).toMatchObject({ statusCode: 404 });
    expect(run('/auth/v1/user')).toMatchObject({ statusCode: 404 });
    expect(run('/')).toMatchObject({ statusCode: 404 });
  });

  it('routes /functions/v1/<name> of supabase-js to each function URL, over HTTPS, uncached (AWS15)', () => {
    const config = staging.template.findResources('AWS::CloudFront::Distribution');
    const [distribution] = Object.values(config) as {
      Properties: {
        DistributionConfig: {
          CacheBehaviors: Record<string, unknown>[];
          Origins: Record<string, unknown>[];
        };
      };
    }[];
    if (!distribution) throw new Error('no distribution');
    const { CacheBehaviors: behaviors, Origins: originsOf } =
      distribution.Properties.DistributionConfig;
    expect(behaviors.map((b) => b.PathPattern).sort()).toEqual(
      FUNCTION_ROUTES.map((r) => `/functions/v1/${r.name}`).sort(),
    );
    expect(FUNCTION_ROUTES.map((r) => r.name).sort()).toEqual([
      'issue-client-cfdi',
      'recommendations',
      'redeem-invitation',
      'shared-document-url',
      'storage-signer',
      'trip-route-path',
      'validate-carrier-cfdi',
    ]);
    for (const behavior of behaviors) {
      expect(behavior).toMatchObject({
        ViewerProtocolPolicy: 'https-only',
        CachePolicyId: '4135ea2d-6df8-44a3-9df3-4b5a84be39ad',
        // A function URL needs its own Host header.
        OriginRequestPolicyId: 'b689b0a8-53d0-40ab-baf2-68738e2966ac',
        AllowedMethods: ['GET', 'HEAD', 'OPTIONS', 'PUT', 'PATCH', 'POST', 'DELETE'],
      });
      expect(behavior.FunctionAssociations).toEqual([
        expect.objectContaining({ EventType: 'viewer-request' }),
      ]);
    }
    const functionOrigins = originsOf.filter((o) => o.CustomOriginConfig !== undefined);
    expect(functionOrigins).toHaveLength(FUNCTION_ROUTES.length);
    for (const origin of functionOrigins) {
      expect(origin.CustomOriginConfig).toMatchObject({
        OriginProtocolPolicy: 'https-only',
        OriginSSLProtocols: ['TLSv1.2'],
      });
      // The origin secret is a dynamic reference to Secrets Manager,
      // resolved by CloudFormation: never a value in the template.
      const headers = origin.OriginCustomHeaders as { HeaderName: string; HeaderValue: unknown }[];
      expect(headers).toHaveLength(1);
      expect(headers[0]?.HeaderName).toBe('x-transport-origin');
      const value = JSON.stringify(headers[0]?.HeaderValue);
      expect(value).toContain('{{resolve:secretsmanager:');
      expect(value).toContain(':SecretString:EDGE_ORIGIN_SECRET::}}');
    }
  });

  it('passes the viewer address, overwriting what the viewer sent', () => {
    const handler = new Function(`${VIEWER_IP_FUNCTION}; return handler;`)() as (event: {
      request: { headers: Record<string, { value: string }> };
      viewer: { ip: string };
    }) => { headers: Record<string, { value: string }> };
    const request = handler({
      request: { headers: { 'x-transport-viewer-ip': { value: '10.0.0.1' } } },
      viewer: { ip: '198.51.100.40' },
    });
    expect(request.headers['x-transport-viewer-ip']).toEqual({ value: '198.51.100.40' });
  });

  it('puts AWS WAF in front: rate limits and the managed rule groups (AWS15)', () => {
    const acl = only(staging.template, 'AWS::WAFv2::WebACL');
    expect(acl.Properties).toMatchObject({ Scope: 'CLOUDFRONT', DefaultAction: { Allow: {} } });
    const rules = acl.Properties.Rules as {
      Name: string;
      Priority: number;
      Action?: unknown;
      Statement: Record<string, Record<string, unknown>>;
    }[];
    expect(rules.map((r) => r.Name)).toEqual([
      'PerSession',
      'PerIp',
      'FunctionsPerSession',
      'AWSManagedRulesAmazonIpReputationList',
      'AWSManagedRulesKnownBadInputsRuleSet',
      'AWSManagedRulesCommonRuleSet',
    ]);
    const settings = EDGE_PROTECTION_SETTINGS.staging;
    expect(rules[0]?.Statement.RateBasedStatement).toMatchObject({
      AggregateKeyType: 'CUSTOM_KEYS',
      Limit: settings.perSessionLimit,
      EvaluationWindowSec: 300,
    });
    expect(rules[1]?.Statement.RateBasedStatement).toMatchObject({
      AggregateKeyType: 'IP',
      Limit: settings.perIpLimit,
    });
    expect(JSON.stringify(rules[2]?.Statement)).toContain('/functions/v1/');
    for (const rule of rules.slice(0, 3)) {
      expect(rule.Action).toMatchObject({ Block: { CustomResponse: { ResponseCode: 429 } } });
    }
    const common = JSON.stringify(rules[5]?.Statement);
    expect(common).toContain('"SizeRestrictions_BODY"');
    expect(common).toContain('"SizeRestrictions_QUERYSTRING"');
    expect(common).toContain('"Count":{}');
    for (const name of MULTIPART_FUNCTIONS) expect(common).toContain(`/functions/v1/${name}`);
    // The distribution uses it.
    staging.template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        WebACLId: { 'Fn::GetAtt': [Match.stringLikeRegexp('^WebAcl'), 'Arn'] },
      }),
    });
  });

  it('copies the JWKS of the user pool into its own secret, with write access to that secret only', () => {
    staging.template.hasResourceProperties('Custom::CognitoJwks', {
      Issuer: { Ref: Match.stringLikeRegexp('^SsmParameterValue.*auth.*issuer') },
      SecretArn: { Ref: Match.stringLikeRegexp('^JwksSecret') },
    });
    const policies = all(staging.template, 'AWS::IAM::Policy').filter(([id]) =>
      id.startsWith('JwksSyncRole'),
    );
    expect(policies).toHaveLength(1);
    const statements = (
      policies[0]?.[1].Properties.PolicyDocument as {
        Statement: { Action: string | string[]; Resource: unknown }[];
      }
    ).Statement;
    const secretStatements = statements.filter((s) =>
      ([] as string[]).concat(s.Action).some((a) => a.startsWith('secretsmanager:')),
    );
    expect(secretStatements.length).toBeGreaterThan(0);
    for (const s of secretStatements) {
      expect(s.Resource).toEqual({ Ref: expect.stringMatching(/^JwksSecret/) });
      expect(([] as string[]).concat(s.Action)).not.toContain('secretsmanager:GetSecretValue');
    }
    // AWS13: and the public keys of the service token keys, nothing else of KMS.
    staging.template.hasResourceProperties('Custom::CognitoJwks', {
      ServiceKeyArns: { Ref: Match.stringLikeRegexp('^SsmParameterValue.*servicetoken.*verify') },
    });
    const kmsStatements = statements.filter((s) =>
      ([] as string[]).concat(s.Action).some((a) => a.startsWith('kms:')),
    );
    expect(kmsStatements).toHaveLength(1);
    expect(kmsStatements[0]?.Action).toBe('kms:GetPublicKey');
    expect(JSON.stringify(kmsStatements[0]?.Resource)).toContain('Fn::Split');
    // The service starts only once the keys are in the secret.
    const service = only(staging.template, 'AWS::ECS::Service');
    expect(service.DependsOn?.some((d) => d.startsWith('JwksSyncResource'))).toBe(true);
  });

  it('tests PostgREST in CI with the same JWT settings (infra/postgrest/test.sh, AWS13)', () => {
    const script = readFileSync(new URL('../../postgrest/test.sh', import.meta.url), 'utf8');
    for (const name of [
      'PGRST_DB_SCHEMAS',
      'PGRST_DB_ANON_ROLE',
      'PGRST_JWT_AUD',
      'PGRST_DB_PRE_REQUEST',
    ] as const) {
      expect(script).toContain(`-e ${name}=${POSTGREST_ENVIRONMENT[name]} `);
    }
    expect(script).toContain(
      `-e PGRST_JWT_ROLE_CLAIM_KEY='${POSTGREST_ENVIRONMENT.PGRST_JWT_ROLE_CLAIM_KEY}'`,
    );
    const dockerfile = readFileSync(new URL('../../postgrest/Dockerfile', import.meta.url), 'utf8');
    const image = /FROM (docker\.io\/postgrest\/postgrest:\S+)/u.exec(dockerfile)?.[1];
    expect(image).toBeDefined();
    expect(script).toContain(image);
  });

  it('publishes the base URL for the apps and the outputs of the deploy workflow', () => {
    staging.template.hasResourceProperties('AWS::SSM::Parameter', { Name: API_PARAMETERS.url });
    for (const output of ['ApiUrl', 'ClusterName', 'ServiceName'])
      staging.template.hasOutput(output, {});
  });

  it('protects production from deletion', () => {
    expect(production.stack.terminationProtection).toBe(true);
    production.template.hasResourceProperties('AWS::ElasticLoadBalancingV2::LoadBalancer', {
      LoadBalancerAttributes: Match.arrayWith([
        { Key: 'deletion_protection.enabled', Value: 'true' },
      ]),
    });
  });
});
