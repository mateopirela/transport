import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { resolveStageConfig, type Stage } from '../config.js';
import { testApp, validationViolations } from '../test-utils.js';
import { CRON_FUNCTION_PREFIX, EDGE_FUNCTIONS } from '../../functions/edge/catalog.ts';
import { AUTH_PARAMETERS } from './auth-stack.js';
import { API_PARAMETERS } from './api-stack.js';
import { FunctionsStack, functionsStacks, INVITED_ACCOUNT_ACTIONS } from './functions-stack.js';
import { LEFTOVER_AGE_MS } from '../../../supabase/functions/redeem-invitation/cognito-redeem.ts';
import { DATA_URL_PARAMETER, SERVICE_TOKEN_SIGNER_TAG } from './service-token-stack.js';

function build(stage: Stage) {
  const app = testApp();
  const { stacks } = buildApp(app, resolveStageConfig(stage), { functionsStacks });
  const stack = stacks.find((s) => s instanceof FunctionsStack);
  if (!(stack instanceof FunctionsStack)) throw new Error('no functions stack');
  return { app, stack, template: Template.fromStack(stack) };
}

interface Resource {
  Properties: Record<string, unknown>;
}
interface Statement {
  Effect: string;
  Action: string | string[];
  Resource: unknown;
  Principal?: unknown;
  Condition?: unknown;
}

const resources = (template: Template, type: string) =>
  Object.values(template.findResources(type)) as Resource[];
const actionsOf = (statement: Statement) =>
  Array.isArray(statement.Action) ? statement.Action : [statement.Action];

describe('FunctionsStack', () => {
  const staging = build('staging');
  const production = build('production');
  const cronNames = EDGE_FUNCTIONS.filter((f) => f.kind === 'invoke').map((f) => f.name);
  const urlNames = EDGE_FUNCTIONS.filter((f) => f.kind === 'url').map((f) => f.name);

  it('synthesizes with no cdk-nag findings in both stages', () => {
    for (const { app } of [staging, production]) {
      app.synth();
      expect(validationViolations(app)).toEqual([]);
    }
  });

  it('creates one Node.js function on ARM per ported Edge Function, outside the VPC', () => {
    const functions = resources(staging.template, 'AWS::Lambda::Function');
    expect(functions).toHaveLength(EDGE_FUNCTIONS.length);
    for (const fn of functions) {
      expect(fn.Properties.Runtime).toBe('nodejs26.x');
      expect(fn.Properties.Architectures).toEqual(['arm64']);
      expect(fn.Properties.VpcConfig).toBeUndefined();
      const variables = (fn.Properties.Environment as { Variables: Record<string, unknown> })
        .Variables;
      // Only references to the secrets, the name of the API URL parameter
      // and the signing key (AWS13); never a value.
      // AWS14: and the files bucket, only for the functions that take files.
      const expected = [
        'DATA_URL_PARAMETER',
        'FUNCTION_SECRET_ARNS',
        'LOG_LEVEL',
        'NODE_OPTIONS',
        'SERVICE_TOKEN_KEY_ARN',
      ];
      const keys = Object.keys(variables).sort();
      expect(keys.filter((key) => key !== 'FILES_BUCKET' && !key.startsWith('COGNITO_'))).toEqual(
        expected,
      );
      if (variables.FILES_BUCKET !== undefined) {
        expect(JSON.stringify(variables.FILES_BUCKET)).toContain('Ref');
      }
      expect(variables.DATA_URL_PARAMETER).toBe('/transport/api/url');
      expect(JSON.stringify(variables.SERVICE_TOKEN_KEY_ARN)).toContain('Ref');
    }
  });

  it('gives the Cognito pool and both app clients to the functions that check their caller (AWS21)', () => {
    const { template } = staging;
    // The name of the SSM parameter behind a `Ref` of the template.
    const source = (ref: string) =>
      (template.findParameters(ref)[ref] as { Default?: string } | undefined)?.Default;
    const checked: string[] = [];
    for (const fn of resources(template, 'AWS::Lambda::Function')) {
      const { Variables } = fn.Properties.Environment as { Variables: Record<string, unknown> };
      // redeem-invitation has the pool alone (AWS22, below).
      if (!('COGNITO_CLIENT_IDS' in Variables)) continue;
      checked.push(
        /^Edge Function (\S+) on Lambda/u.exec(String(fn.Properties.Description))?.[1] ?? '',
      );
      expect(source((Variables.COGNITO_USER_POOL_ID as { Ref: string }).Ref)).toBe(
        AUTH_PARAMETERS.userPoolId,
      );
      const [separator, refs] = (
        Variables.COGNITO_CLIENT_IDS as { 'Fn::Join': [string, unknown[]] }
      )['Fn::Join'];
      const parts = refs.map((part) =>
        typeof part === 'string' ? part : source((part as { Ref: string }).Ref),
      );
      expect(parts.join(separator)).toBe(
        `${AUTH_PARAMETERS.webClientId},${AUTH_PARAMETERS.mobileClientId}`,
      );
    }
    expect(checked.sort()).toEqual([
      'issue-client-cfdi',
      'operator-assistant',
      'shared-document-url',
      'trip-route-path',
      'validate-carrier-cfdi',
    ]);
  });

  it('names the cron functions transport-cron-* and gives them no URL and no retries', () => {
    const named = resources(staging.template, 'AWS::Lambda::Function')
      .map((fn) => fn.Properties.FunctionName)
      .filter((name) => name !== undefined);
    expect(named.sort()).toEqual(cronNames.map((name) => `${CRON_FUNCTION_PREFIX}${name}`).sort());
    expect(Object.keys(staging.stack.urls).sort()).toEqual([...urlNames].sort());
    const configs = resources(staging.template, 'AWS::Lambda::EventInvokeConfig');
    expect(configs).toHaveLength(cronNames.length);
    for (const config of configs) {
      expect(config.Properties.MaximumRetryAttempts).toBe(0);
    }
  });

  it('gives each browser-facing function a URL whose caller the handler checks', () => {
    const urls = resources(staging.template, 'AWS::Lambda::Url');
    expect(urls).toHaveLength(urlNames.length);
    for (const url of urls) {
      expect(url.Properties.AuthType).toBe('NONE');
      // The handler answers CORS itself (as on Supabase).
      expect(url.Properties.Cors).toBeUndefined();
    }
  });

  it('lets each role write its logs, read its secrets and sign service tokens, and nothing else', () => {
    const allowed = new Set([
      'logs:CreateLogStream',
      'logs:PutLogEvents',
      'secretsmanager:GetSecretValue',
      'secretsmanager:DescribeSecret',
      'kms:Sign',
      'ssm:GetParameter',
    ]);
    const policies = resources(staging.template, 'AWS::IAM::Policy');
    expect(policies.length).toBeGreaterThanOrEqual(EDGE_FUNCTIONS.length);
    for (const policy of policies) {
      const statements = (policy.Properties.PolicyDocument as { Statement: Statement[] }).Statement;
      for (const statement of statements) {
        expect(statement.Resource).not.toBe('*');
        // AWS14: S3 is checked per function below.
        if (actionsOf(statement).every((action) => action.startsWith('s3:'))) continue;
        // AWS22: and Cognito.
        if (actionsOf(statement).every((action) => action.startsWith('cognito-idp:'))) continue;
        expect(statement.Effect).toBe('Allow');
        for (const action of actionsOf(statement)) expect(allowed).toContain(action);
      }
    }
    for (const role of resources(staging.template, 'AWS::IAM::Role')) {
      expect(role.Properties.ManagedPolicyArns).toBeUndefined();
    }
  });

  it('lets only redeem-invitation manage accounts, in our user pool alone (AWS22)', () => {
    for (const { template } of [staging, production]) {
      const policies = resources(template, 'AWS::IAM::Policy').flatMap((policy) =>
        (policy.Properties.PolicyDocument as { Statement: Statement[] }).Statement.filter((st) =>
          actionsOf(st).some((action) => action.startsWith('cognito-idp:')),
        ).map((statement) => ({ statement, roles: JSON.stringify(policy.Properties.Roles) })),
      );
      expect(policies).toHaveLength(1);
      const [granted] = policies;
      expect(granted?.roles).toContain('RedeemInvitationRole');
      expect(actionsOf(granted?.statement as Statement).sort()).toEqual([
        ...INVITED_ACCOUNT_ACTIONS,
      ]);
      const resource = JSON.stringify(granted?.statement.Resource);
      expect(resource).toContain(':userpool/');
      expect(resource).not.toContain('*');

      const fn = resources(template, 'AWS::Lambda::Function').find((candidate) =>
        String(candidate.Properties.Description).startsWith('Edge Function redeem-invitation '),
      );
      const { Variables } = fn?.Properties.Environment as { Variables: Record<string, unknown> };
      const { Ref } = Variables.COGNITO_USER_POOL_ID as { Ref: string };
      expect((template.findParameters(Ref)[Ref] as { Default?: string }).Default).toBe(
        AUTH_PARAMETERS.userPoolId,
      );
      expect(resource).toContain(`{"Ref":"${Ref}"}`);
      // An attempt is over before another one may remove what it left.
      expect(Number(fn?.Properties.Timeout) * 1000).toBeLessThan(LEFTOVER_AGE_MS);
    }
  });

  it('gives S3 only to the functions that take files, each on its own folder (AWS14)', () => {
    const { template } = staging;
    const functions = template.findResources('AWS::Lambda::Function');
    const policies = Object.values(template.findResources('AWS::IAM::Policy')) as Resource[];
    const statementsOfRole = (roleId: string) =>
      policies
        .filter((policy) => JSON.stringify(policy.Properties.Roles).includes(`"${roleId}"`))
        .flatMap(
          (policy) => (policy.Properties.PolicyDocument as { Statement: Statement[] }).Statement,
        );
    for (const spec of EDGE_FUNCTIONS) {
      const entry = Object.entries(functions).find(([, fn]) =>
        JSON.stringify(fn).includes(`Edge Function ${spec.name} on Lambda`),
      );
      expect(entry, spec.name).toBeDefined();
      const roleId = (
        (entry?.[1] as Resource).Properties.Role as { 'Fn::GetAtt': [string, string] }
      )['Fn::GetAtt'][0];
      const s3 = statementsOfRole(roleId).filter((st) =>
        actionsOf(st).some((action) => action.startsWith('s3:')),
      );
      if (!spec.files) {
        expect(s3, spec.name).toEqual([]);
        continue;
      }
      for (const statement of s3) {
        expect(JSON.stringify(statement.Resource)).toContain(`/${spec.files.folder}/*`);
      }
      const allows = s3
        .filter((st) => st.Effect === 'Allow')
        .flatMap(actionsOf)
        .sort();
      expect(allows, spec.name).toEqual(
        spec.files.write
          ? ['s3:DeleteObjectTagging', 's3:GetObject', 's3:PutObject', 's3:PutObjectTagging']
          : ['s3:GetObject'],
      );
      const denies = s3.filter((st) => st.Effect === 'Deny');
      expect(denies.map((st) => st.Condition)).toEqual(
        spec.files.write
          ? [
              { Null: { 's3:if-none-match': 'true' } },
              { StringNotEquals: { 's3:RequestObjectTag/transport-upload': 'pending' } },
            ]
          : [],
      );
    }
    expect(EDGE_FUNCTIONS.filter((spec) => spec.files).map((spec) => spec.name)).toEqual([
      'shared-document-url',
      'issue-client-cfdi',
      'validate-carrier-cfdi',
    ]);
  });

  it('registers operator-assistant as a URL function that checks its caller, with no files or account access', () => {
    for (const { template } of [staging, production]) {
      const spec = EDGE_FUNCTIONS.find((candidate) => candidate.name === 'operator-assistant');
      expect(spec).toBeDefined();
      expect(spec?.kind).toBe('url');
      expect(spec?.files).toBeUndefined();

      const functions = template.findResources('AWS::Lambda::Function');
      const entry = Object.entries(functions).find(([, fn]) =>
        JSON.stringify(fn).includes('Edge Function operator-assistant on Lambda'),
      );
      expect(entry).toBeDefined();
      const fn = entry?.[1] as Resource;
      // URL functions carry no fixed name (only the cron ones do).
      expect(fn.Properties.FunctionName).toBeUndefined();
      expect(fn.Properties.Runtime).toBe('nodejs26.x');
      expect(fn.Properties.Architectures).toEqual(['arm64']);
      expect(fn.Properties.VpcConfig).toBeUndefined();

      // Env vars: references only (secret ARNs, pool and client ids), never a provider key value.
      const { Variables } = fn.Properties.Environment as { Variables: Record<string, unknown> };
      expect(Variables.FILES_BUCKET).toBeUndefined();
      expect(Variables.COGNITO_USER_POOL_ID).toBeDefined();
      expect(Variables.COGNITO_CLIENT_IDS).toBeDefined();
      expect(JSON.stringify(Variables.FUNCTION_SECRET_ARNS)).toContain('Ref');
      for (const key of Object.keys(Variables)) {
        expect(key).not.toMatch(/API_KEY|PROVIDER_KEY|SECRET_VALUE/u);
      }
      expect(Variables.DATA_URL_PARAMETER).toBe('/transport/api/url');

      // Permissions: no S3 and no Cognito admin actions on its role.
      const roleId = (fn.Properties.Role as { 'Fn::GetAtt': [string, string] })['Fn::GetAtt'][0];
      const statements = resources(template, 'AWS::IAM::Policy')
        .filter((policy) => JSON.stringify(policy.Properties.Roles).includes(`"${roleId}"`))
        .flatMap(
          (policy) => (policy.Properties.PolicyDocument as { Statement: Statement[] }).Statement,
        );
      expect(statements.length).toBeGreaterThan(0);
      for (const statement of statements) {
        for (const action of actionsOf(statement)) {
          expect(action.startsWith('s3:')).toBe(false);
          expect(action.startsWith('cognito-idp:')).toBe(false);
        }
        expect(statement.Resource).not.toBe('*');
      }

      // Its URL is published like the other browser-facing functions.
      const names = resources(template, 'AWS::SSM::Parameter').map((p) => p.Properties.Name);
      expect(names).toContain('/transport/functions/operator-assistant/url');
      expect(Object.keys(staging.stack.urls)).toContain('operator-assistant');
    }
  });

  it('signs service tokens with the signing key only, RS256 only, from tagged roles (AWS13)', () => {
    const signing = resources(staging.template, 'AWS::IAM::Policy').flatMap((policy) =>
      (policy.Properties.PolicyDocument as { Statement: Statement[] }).Statement.filter((s) =>
        actionsOf(s).includes('kms:Sign'),
      ),
    );
    expect(signing).toHaveLength(EDGE_FUNCTIONS.length);
    for (const statement of signing) {
      expect(actionsOf(statement)).toEqual(['kms:Sign']);
      expect(JSON.stringify(statement.Resource)).toContain('Ref');
      expect(statement.Condition).toEqual({
        StringEquals: { 'kms:SigningAlgorithm': 'RSASSA_PKCS1_V1_5_SHA_256' },
      });
    }
    for (const role of resources(staging.template, 'AWS::IAM::Role')) {
      expect(role.Properties.Tags).toEqual(
        expect.arrayContaining([
          { Key: SERVICE_TOKEN_SIGNER_TAG.key, Value: SERVICE_TOKEN_SIGNER_TAG.value },
        ]),
      );
    }
    expect(DATA_URL_PARAMETER).toBe(API_PARAMETERS.url);
    // And they read the API URL parameter, nothing else of SSM.
    const reads = resources(staging.template, 'AWS::IAM::Policy').flatMap((policy) =>
      (policy.Properties.PolicyDocument as { Statement: Statement[] }).Statement.filter((s) =>
        actionsOf(s).some((a) => a.startsWith('ssm:')),
      ),
    );
    expect(reads).toHaveLength(EDGE_FUNCTIONS.length);
    for (const statement of reads) {
      expect(actionsOf(statement)).toEqual(['ssm:GetParameter']);
      expect(JSON.stringify(statement.Resource)).toContain(':parameter/transport/api/url');
    }
  });

  it('keeps no secret value in the template', () => {
    const secrets = resources(staging.template, 'AWS::SecretsManager::Secret');
    // One per function, the data API and the origin secret of AWS15.
    expect(secrets).toHaveLength(EDGE_FUNCTIONS.length + 2);
    for (const secret of secrets) {
      const value = secret.Properties.SecretString;
      if (value !== undefined) {
        for (const v of Object.values(JSON.parse(value as string) as Record<string, string>)) {
          expect(v).toBe('');
        }
      } else {
        const generate = secret.Properties.GenerateSecretString as { GenerateStringKey: string };
        expect(['NOTIFICATIONS_DISPATCH_SECRET', 'EDGE_ORIGIN_SECRET']).toContain(
          generate.GenerateStringKey,
        );
      }
    }
  });

  it('opens a Lambda endpoint that only invokes the cron and database functions of this account', () => {
    const endpoints = resources(staging.template, 'AWS::EC2::VPCEndpoint');
    expect(endpoints).toHaveLength(1);
    const [endpoint] = endpoints;
    expect(endpoint?.Properties.VpcEndpointType).toBe('Interface');
    expect(endpoint?.Properties.PrivateDnsEnabled).toBe(true);
    expect(JSON.stringify(endpoint?.Properties.ServiceName)).toContain('lambda');
    const statements = (endpoint?.Properties.PolicyDocument as { Statement: Statement[] })
      .Statement;
    // AWS9: the cron functions; AWS10: the realtime publisher (transport-<stage>-db-*).
    expect(statements).toHaveLength(2);
    for (const statement of statements) {
      expect(statement.Action).toBe('lambda:InvokeFunction');
      expect(JSON.stringify(statement.Condition)).toContain('aws:PrincipalAccount');
    }
    expect(JSON.stringify(statements[0]?.Resource)).toContain(`:function:${CRON_FUNCTION_PREFIX}*`);
    expect(JSON.stringify(statements[1]?.Resource)).toContain(':function:transport-staging-db-*');
    // One AZ in staging, two in production (like the endpoints of AWS1).
    expect((endpoint?.Properties.SubnetIds as unknown[]).length).toBe(1);
    const [productionEndpoint] = resources(production.template, 'AWS::EC2::VPCEndpoint');
    expect((productionEndpoint?.Properties.SubnetIds as unknown[]).length).toBe(2);
  });

  it('publishes the URLs and the data API secret in SSM', () => {
    const names = resources(staging.template, 'AWS::SSM::Parameter').map((p) => p.Properties.Name);
    expect(names.sort()).toEqual(
      [
        '/transport/functions/data-api-secret-arn',
        '/transport/functions/origin-secret-arn',
        ...urlNames.map((name) => `/transport/functions/${name}/url`),
      ].sort(),
    );
  });

  it('gives the origin secret of AWS15 to the URL functions only, last in their secret list', () => {
    const originId = Object.keys(
      staging.template.findResources('AWS::SecretsManager::Secret'),
    ).find((id) => id.startsWith('OriginSecret'));
    expect(originId).toBeDefined();
    const functions = resources(staging.template, 'AWS::Lambda::Function');
    let withOrigin = 0;
    for (const fn of functions) {
      const arns = JSON.stringify(
        (fn.Properties.Environment as { Variables: Record<string, unknown> }).Variables
          .FUNCTION_SECRET_ARNS,
      );
      const cron = typeof fn.Properties.FunctionName === 'string';
      if (cron) {
        expect(arns).not.toContain(originId);
      } else {
        expect(arns).toContain(originId);
        // The origin secret is the last reference of the list.
        expect(arns.lastIndexOf('{"Ref":')).toBe(arns.indexOf(`{"Ref":"${originId}"}`));
        withOrigin += 1;
      }
    }
    expect(withOrigin).toBe(urlNames.length);
  });

  it('reserves no concurrency while the account keeps its limit of 10 (AWS15)', () => {
    for (const { template } of [staging, production]) {
      for (const fn of resources(template, 'AWS::Lambda::Function')) {
        expect(fn.Properties.ReservedConcurrentExecutions).toBeUndefined();
      }
    }
  });

  it('keeps logs and secrets of production when the stack goes away', () => {
    for (const type of ['AWS::Logs::LogGroup', 'AWS::SecretsManager::Secret']) {
      for (const resource of Object.values(production.template.findResources(type))) {
        expect((resource as { DeletionPolicy?: string }).DeletionPolicy).toBe('Retain');
      }
    }
  });
});
