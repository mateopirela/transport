import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { resolveStageConfig, type Stage } from '../config.js';
import { testApp, validationViolations } from '../test-utils.js';
import { AUTH_PARAMETERS, AuthStack, authStacks } from './auth-stack.js';
import { SMS_CONFIGURATION_SET } from './sms-stack.js';

function build(stage: Stage) {
  const app = testApp();
  const { stacks } = buildApp(app, resolveStageConfig(stage), { authStacks });
  const stack = stacks.find((s) => s instanceof AuthStack);
  if (!(stack instanceof AuthStack)) throw new Error('no auth stack');
  return { app, stack, template: Template.fromStack(stack) };
}

interface Resource {
  Properties: Record<string, unknown>;
}

interface Statement {
  Effect: string;
  Action: string | string[];
  Resource: unknown;
}

function statements(template: Template): Statement[] {
  const inline = Object.values(template.findResources('AWS::IAM::Role')).flatMap((r) =>
    (
      ((r as Resource).Properties.Policies ?? []) as {
        PolicyDocument: { Statement: Statement[] };
      }[]
    ).flatMap((p) => p.PolicyDocument.Statement),
  );
  const policies = Object.values(template.findResources('AWS::IAM::Policy')).flatMap(
    (p) => ((p as Resource).Properties.PolicyDocument as { Statement: Statement[] }).Statement,
  );
  return [...inline, ...policies];
}

const actionsOf = (s: Statement) => ([] as string[]).concat(s.Action);

describe('AuthStack', () => {
  const staging = build('staging');
  const production = build('production');

  it('signs in with email or phone and the platform password policy', () => {
    for (const { template } of [staging, production]) {
      template.hasResourceProperties('AWS::Cognito::UserPool', {
        UsernameAttributes: ['email', 'phone_number'],
        UsernameConfiguration: { CaseSensitive: false },
        AutoVerifiedAttributes: ['email', 'phone_number'],
        Policies: {
          PasswordPolicy: Match.objectLike({ MinimumLength: 8, RequireNumbers: true }),
        },
        MfaConfiguration: 'OPTIONAL',
        // SMS_MFA is required by Cognito with an SMS configuration and optional MFA.
        EnabledMfas: Match.arrayEquals(['SMS_MFA', 'SOFTWARE_TOKEN_MFA']),
        // Remembered devices would skip the TOTP challenge, and the pre token
        // trigger relies on every sign-in of a TOTP account passing it.
        DeviceConfiguration: Match.absent(),
      });
    }
  });

  it('keeps the platform user id immutable and out of what the apps can write', () => {
    staging.template.hasResourceProperties('AWS::Cognito::UserPool', {
      Schema: Match.arrayWith([
        Match.objectLike({ Name: 'app_user_id', Mutable: false, AttributeDataType: 'String' }),
      ]),
    });
    const clients = Object.values(
      staging.template.findResources('AWS::Cognito::UserPoolClient'),
    ) as Resource[];
    expect(clients).toHaveLength(2);
    for (const client of clients) {
      expect(client.Properties.WriteAttributes).not.toContain('custom:app_user_id');
      expect(client.Properties.WriteAttributes).toEqual(
        expect.arrayContaining(['email', 'phone_number', 'name']),
      );
      expect(client.Properties.ReadAttributes).toContain('custom:app_user_id');
      // AWS12: the sign-up's choices, user-controlled like Supabase's metadata.
      expect(client.Properties.WriteAttributes).toContain('custom:signup');
      expect(client.Properties.ReadAttributes).toContain('custom:signup');
      // Public clients with the password flow only (the one migration needs).
      expect(client.Properties.GenerateSecret).toBe(false);
      expect([...(client.Properties.ExplicitAuthFlows as string[])].sort()).toEqual([
        'ALLOW_REFRESH_TOKEN_AUTH',
        'ALLOW_USER_PASSWORD_AUTH',
      ]);
      expect(client.Properties.PreventUserExistenceErrors).toBe('ENABLED');
      expect(client.Properties.EnableTokenRevocation).toBe(true);
      expect(client.Properties.AllowedOAuthFlowsUserPoolClient).toBe(false);
    }
  });

  it('keeps the sign-up choices in a mutable custom attribute (AWS12)', () => {
    staging.template.hasResourceProperties('AWS::Cognito::UserPool', {
      Schema: Match.arrayWith([
        Match.objectLike({
          Name: 'signup',
          Mutable: true,
          AttributeDataType: 'String',
          StringAttributeConstraints: { MinLength: '0', MaxLength: '2048' },
        }),
      ]),
    });
  });

  it('wires the pre token (version 2), migrate user and pre sign-up triggers', () => {
    staging.template.hasResourceProperties('AWS::Cognito::UserPool', {
      LambdaConfig: {
        PreTokenGenerationConfig: {
          LambdaArn: { 'Fn::GetAtt': [Match.stringLikeRegexp('^PreTokenGeneration'), 'Arn'] },
          LambdaVersion: 'V2_0',
        },
        UserMigration: { 'Fn::GetAtt': [Match.stringLikeRegexp('^MigrateUser'), 'Arn'] },
        PreSignUp: { 'Fn::GetAtt': [Match.stringLikeRegexp('^PreSignUp'), 'Arn'] },
      },
    });
    // The three triggers (pre token, migrate user, pre sign-up; the fourth
    // function is the AwsCustomResource one that sets the account default
    // protect configuration). Without SES_DOMAIN there is no custom message
    // trigger (AWS19, email-stack.test.ts).
    const functions = Object.entries(staging.template.findResources('AWS::Lambda::Function'))
      .filter(([id]) => !id.startsWith('AWS679f53fac002430cb0da5b7982bd2287'))
      .map(([, fn]) => fn as Resource);
    expect(functions).toHaveLength(3);
    for (const fn of functions) {
      expect(fn.Properties.Runtime).toBe('nodejs26.x');
      // Cognito waits 5 seconds for a trigger.
      expect(fn.Properties.Timeout).toBe(5);
      // Out of the VPC: Migrate user and Pre sign-up reach Supabase over the
      // internet and the VPC has no NAT Gateway.
      expect(fn.Properties.VpcConfig).toBeUndefined();
    }
    // Only Cognito invokes them.
    for (const permission of Object.values(
      staging.template.findResources('AWS::Lambda::Permission'),
    ) as Resource[]) {
      expect(permission.Properties.Principal).toBe('cognito-idp.amazonaws.com');
    }
  });

  it('gives each trigger only what it needs', () => {
    const all = statements(staging.template);
    const adminGetUser = all.filter((s) => actionsOf(s).includes('cognito-idp:AdminGetUser'));
    expect(adminGetUser).toHaveLength(1);
    expect(adminGetUser[0]?.Resource).toEqual({
      'Fn::GetAtt': [expect.stringMatching(/^UserPool/u), 'Arn'],
    });
    // X7: one trigger changes the sign-in of an operator; three look one up.
    for (const [action, roles] of [
      ['cognito-idp:AdminUpdateUserAttributes', ['PreToken']],
      ['cognito-idp:ListUsers', ['PreToken', 'MigrateUser', 'PreSignUp']],
    ] as const) {
      const policies = (
        Object.values(staging.template.findResources('AWS::IAM::Policy')) as Resource[]
      ).filter((policy) => JSON.stringify(policy).includes(action));
      expect(policies).toHaveLength(1);
      const granted = JSON.stringify(policies[0]?.Properties.Roles);
      expect(policies[0]?.Properties.Roles).toHaveLength(roles.length);
      for (const role of roles) expect(granted).toContain(role);
      expect(all.filter((s) => actionsOf(s).includes(action))[0]?.Resource).toEqual({
        'Fn::GetAtt': [expect.stringMatching(/^UserPool/u), 'Arn'],
      });
    }
    // The apps cannot write the attribute that marks such a change.
    for (const client of Object.values(
      staging.template.findResources('AWS::Cognito::UserPoolClient'),
    ) as Resource[]) {
      expect(client.Properties.WriteAttributes).not.toContain('preferred_username');
    }
    // Migrate user, Pre sign-up and the token trigger (X7) read the Supabase secret, and nothing else.
    const secretReads = all.filter((s) => actionsOf(s).includes('secretsmanager:GetSecretValue'));
    expect(secretReads).toHaveLength(3);
    for (const read of secretReads) {
      expect(read.Resource).toEqual({ Ref: expect.stringMatching(/^SupabaseMigrationSecret/u) });
    }
    for (const s of all) {
      expect(actionsOf(s).some((a) => a.endsWith(':*') || a === '*')).toBe(false);
      // On "*" only the Cognito SMS send (next test) and removing the
      // account default protect configuration, which names no resource.
      if (s.Resource === '*') {
        expect([
          ['sms-voice:SendTextMessage'],
          ['sms-voice:DeleteAccountDefaultProtectConfiguration'],
        ]).toContainEqual(actionsOf(s));
      }
    }
  });

  it('sends SMS straight through the End User Messaging configuration set of AWS3', () => {
    staging.template.hasResourceProperties('AWS::Cognito::UserPool', {
      SmsConfiguration: {
        EumsSms: Match.objectLike({
          ConfigurationSetName: SMS_CONFIGURATION_SET,
          ExternalId: 'transport-cognito-sms',
        }),
        SnsCallerArn: Match.absent(),
      },
    });
    const send = statements(staging.template).filter((s) =>
      actionsOf(s).includes('sms-voice:SendTextMessage'),
    );
    expect(send).toHaveLength(1);
    // Cognito checks the role without the configuration set (IAM evaluates
    // that against "*"); the Mexico-only rule holds account-wide instead.
    expect(send[0]?.Resource).toBe('*');
    expect(actionsOf(send[0] as never)).toEqual(['sms-voice:SendTextMessage']);
    const accountDefault = JSON.stringify(staging.template.findResources('Custom::AWS'));
    expect(accountDefault).toContain('SetAccountDefaultProtectConfiguration');
    expect(accountDefault).toContain('DeleteAccountDefaultProtectConfiguration');
    const pool = Object.values(
      staging.template.findResources('AWS::Cognito::UserPool'),
    )[0] as Resource & { DependsOn?: string[] };
    expect(JSON.stringify(pool.DependsOn)).toContain('SmsAccountDefaultProtect');
    expect(statements(staging.template).some((s) => actionsOf(s).includes('sns:Publish'))).toBe(
      false,
    );
    staging.template.hasResourceProperties('AWS::IAM::Role', {
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({
            Principal: { Service: 'cognito-idp.amazonaws.com' },
            Condition: {
              StringEquals: Match.objectLike({ 'sts:ExternalId': 'transport-cognito-sms' }),
            },
          }),
        ],
      },
    });
  });

  it('turns threat protection on in production only', () => {
    staging.template.hasResourceProperties('AWS::Cognito::UserPool', {
      UserPoolTier: 'ESSENTIALS',
      UserPoolAddOns: Match.absent(),
      DeletionProtection: 'INACTIVE',
    });
    production.template.hasResourceProperties('AWS::Cognito::UserPool', {
      UserPoolTier: 'PLUS',
      UserPoolAddOns: { AdvancedSecurityMode: 'ENFORCED' },
      DeletionProtection: 'ACTIVE',
    });
  });

  it('keeps the Supabase values out of the template', () => {
    const [secret] = Object.values(
      staging.template.findResources('AWS::SecretsManager::Secret'),
    ) as Resource[];
    expect(secret?.Properties.SecretString).toBeUndefined();
    expect(JSON.stringify(staging.template.toJSON())).not.toMatch(/supabase\.co/u);
  });

  it('publishes the pool for the apps and PostgREST', () => {
    for (const name of Object.values(AUTH_PARAMETERS)) {
      staging.template.hasResourceProperties('AWS::SSM::Parameter', { Name: name });
    }
  });

  it('passes cdk-nag with only the acknowledged findings', () => {
    expect(validationViolations(staging.app)).toEqual([]);
    expect(validationViolations(production.app)).toEqual([]);
  });
});
