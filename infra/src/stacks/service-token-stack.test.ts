import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { resolveStageConfig, type Stage } from '../config.js';
import { testApp, validationViolations } from '../test-utils.js';
import { apiStacks } from './api-stack.js';
import { authStacks } from './auth-stack.js';
import { databaseStacks } from './database-stack.js';
import { functionsStacks } from './functions-stack.js';
import { realtimeStacks } from './realtime-stack.js';
import {
  SERVICE_TOKEN_KEYS,
  SERVICE_TOKEN_PARAMETERS,
  SERVICE_TOKEN_SIGNER_TAG,
  ServiceTokenStack,
  serviceTokenStacks,
} from './service-token-stack.js';
import { smsStacks } from './sms-stack.js';
import { storageStacks } from './storage-stack.js';

function build(stage: Stage) {
  const app = testApp();
  const { stacks } = buildApp(app, resolveStageConfig(stage), {
    apiStacks,
    authStacks,
    databaseStacks,
    functionsStacks,
    realtimeStacks,
    serviceTokenStacks,
    smsStacks,
    storageStacks,
  });
  const stack = stacks.find((s) => s instanceof ServiceTokenStack);
  if (!(stack instanceof ServiceTokenStack)) throw new Error('no service token stack');
  return { app, stack, stacks, template: Template.fromStack(stack) };
}

interface Resource {
  Properties: Record<string, unknown>;
  DeletionPolicy?: string;
}
interface Statement {
  Sid?: string;
  Effect: string;
  Principal?: unknown;
  Action: string | string[];
  Condition?: Record<string, Record<string, string>>;
}
interface PolicyStatement {
  Effect: string;
  Action: string | string[];
  Resource: unknown;
  Condition?: unknown;
}
const resources = (template: Template, type: string) =>
  Object.values(template.findResources(type)) as Resource[];
const actionsOf = (s: { Action: string | string[] }) => ([] as string[]).concat(s.Action);

describe('ServiceTokenStack', () => {
  const staging = build('staging');
  const production = build('production');

  it('synthesizes the whole app with no cdk-nag findings in both stages', () => {
    for (const { app } of [staging, production]) {
      app.synth();
      expect(validationViolations(app)).toEqual([]);
    }
  });

  it('creates one RSA 2048 signing key per version, kept in production', () => {
    const keys = resources(staging.template, 'AWS::KMS::Key');
    expect(keys).toHaveLength(SERVICE_TOKEN_KEYS.length);
    for (const key of keys) {
      expect(key.Properties.KeySpec).toBe('RSA_2048');
      expect(key.Properties.KeyUsage).toBe('SIGN_VERIFY');
      expect(key.Properties.EnableKeyRotation).toBe(false);
    }
    for (const key of resources(production.template, 'AWS::KMS::Key')) {
      expect(key.DeletionPolicy).toBe('Retain');
    }
  });

  it('denies kms:Sign to every principal without the signer tag, and any algorithm but RS256', () => {
    for (const key of resources(staging.template, 'AWS::KMS::Key')) {
      const statements = (key.Properties.KeyPolicy as { Statement: Statement[] }).Statement;
      expect(statements).toContainEqual(
        expect.objectContaining({
          Sid: 'SignOnlyTaggedServiceTokenSigners',
          Effect: 'Deny',
          Principal: { AWS: '*' },
          Action: 'kms:Sign',
          Condition: {
            StringNotEquals: {
              [`aws:PrincipalTag/${SERVICE_TOKEN_SIGNER_TAG.key}`]: SERVICE_TOKEN_SIGNER_TAG.value,
            },
          },
        }),
      );
      expect(statements).toContainEqual(
        expect.objectContaining({
          Sid: 'SignOnlyRs256',
          Effect: 'Deny',
          Action: 'kms:Sign',
          Condition: { StringNotEquals: { 'kms:SigningAlgorithm': 'RSASSA_PKCS1_V1_5_SHA_256' } },
        }),
      );
      // Nobody outside the account: the only Allow is the account itself.
      const allows = statements.filter((s) => s.Effect === 'Allow');
      expect(allows).toHaveLength(1);
      expect(JSON.stringify(allows[0]?.Principal)).toContain(':root');
    }
  });

  it('publishes the signing key and the trusted keys in SSM', () => {
    for (const name of Object.values(SERVICE_TOKEN_PARAMETERS)) {
      staging.template.hasResourceProperties('AWS::SSM::Parameter', { Name: name });
    }
  });

  it('lets only the 8 functions and the storage signer sign; nothing else in the app may', () => {
    staging.app.synth();
    const signers: string[] = [];
    for (const stack of staging.stacks) {
      const template = Template.fromStack(stack);
      for (const [id, policy] of Object.entries(template.findResources('AWS::IAM::Policy'))) {
        const statements = (
          (policy as Resource).Properties.PolicyDocument as { Statement: PolicyStatement[] }
        ).Statement;
        for (const statement of statements) {
          const actions = actionsOf(statement);
          // No wildcard that would include kms:Sign.
          expect(actions.some((a) => a === '*' || a === 'kms:*' || a === 'kms:Sign*')).toBe(false);
          if (actions.includes('kms:Sign')) signers.push(`${stack.stackName}/${id}`);
        }
      }
    }
    expect(signers.filter((s) => s.startsWith('TransportFunctions/'))).toHaveLength(8);
    expect(signers.filter((s) => s.startsWith('TransportStorage/'))).toHaveLength(1);
    expect(signers).toHaveLength(9);
  });

  it('deploys before PostgREST, the functions and the storage signer', () => {
    staging.app.synth();
    for (const id of ['TransportApi', 'TransportFunctions', 'TransportStorage']) {
      const stack = staging.stacks.find((s) => s.stackName === id);
      expect(stack?.dependencies.map((s) => s.stackName)).toContain('TransportServiceToken');
    }
    // The API deploys after the functions (AWS15): they read its URL at run time.
    const functions = staging.stacks.find((s) => s.stackName === 'TransportFunctions');
    expect(functions?.dependencies.map((s) => s.stackName)).not.toContain('TransportApi');
  });

  it('refuses a key list without exactly one signing key or with repeated versions', () => {
    const config = resolveStageConfig('staging');
    expect(
      () =>
        new ServiceTokenStack(testApp(), 'A', { config, keys: [{ version: 1, signing: false }] }),
    ).toThrow(/Exactly one/u);
    expect(
      () =>
        new ServiceTokenStack(testApp(), 'B', {
          config,
          keys: [
            { version: 1, signing: true },
            { version: 1, signing: false },
          ],
        }),
    ).toThrow(/unique/u);
    const rotating = new ServiceTokenStack(testApp(), 'C', {
      config,
      keys: [
        { version: 1, signing: false },
        { version: 2, signing: true },
      ],
    });
    expect(Object.keys(rotating.keys)).toEqual(['1', '2']);
  });
});
