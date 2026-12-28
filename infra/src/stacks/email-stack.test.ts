import { App, Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { resolveStageConfig, type Stage } from '../config.js';
import { testApp, validationViolations } from '../test-utils.js';
import { AuthStack } from './auth-stack.js';
import {
  EMAIL_ALARM_THRESHOLDS,
  EMAIL_CONFIGURATION_SET,
  EMAIL_STACK_ID,
  EmailStack,
  resolveEmailSettings,
} from './email-stack.js';

const DOMAIN = 'example.com';

function build(stage: Stage, context: Record<string, string | boolean> = {}) {
  const app = testApp(context);
  const { stacks } = buildApp(app, resolveStageConfig(stage));
  app.synth();
  const auth = stacks.find((s) => s instanceof AuthStack);
  if (!(auth instanceof AuthStack)) throw new Error('no auth stack');
  const email = stacks.find((s) => s instanceof EmailStack);
  return { app, stacks, auth, authTemplate: Template.fromStack(auth), email };
}

function context(values: Record<string, unknown>): App {
  return new App({ context: values });
}

describe('resolveEmailSettings', () => {
  it('has no domain by default', () => {
    expect(resolveEmailSettings(context({}))).toEqual({ ready: false });
    expect(resolveEmailSettings(context({ sesDomain: '  ' }))).toEqual({ ready: false });
  });

  it('normalizes the domain and reads sesReady from the command line', () => {
    expect(resolveEmailSettings(context({ sesDomain: ' Example.COM. ' }))).toEqual({
      domain: DOMAIN,
      ready: false,
    });
    expect(resolveEmailSettings(context({ sesDomain: DOMAIN, sesReady: 'true' }))).toEqual({
      domain: DOMAIN,
      ready: true,
    });
    expect(resolveEmailSettings(context({ sesDomain: DOMAIN, sesReady: 'false' })).ready).toBe(
      false,
    );
  });

  it('refuses what is not a domain and sesReady without one', () => {
    for (const bad of [
      'no-reply@example.com',
      'https://example.com',
      'example',
      'exa mple.com',
      '-x.com',
    ]) {
      expect(() => resolveEmailSettings(context({ sesDomain: bad }))).toThrow(/not a domain/u);
    }
    expect(() => resolveEmailSettings(context({ sesDomain: 42 }))).toThrow(/domain name/u);
    expect(() => resolveEmailSettings(context({ sesReady: 'true' }))).toThrow(/needs sesDomain/u);
  });
});

describe('without SES_DOMAIN (the default)', () => {
  const { stacks, authTemplate } = build('production');

  it('creates no email stack and keeps Cognito default sender', () => {
    expect(stacks.map((s) => s.stackName)).not.toContain(EMAIL_STACK_ID);
    const pool = Object.values(authTemplate.findResources('AWS::Cognito::UserPool'))[0] as {
      Properties: Record<string, unknown>;
    };
    // No EmailConfiguration means COGNITO_DEFAULT.
    expect(pool.Properties.EmailConfiguration).toBeUndefined();
    const customResources = Object.keys(authTemplate.findResources('Custom::AWS'));
    expect(customResources.some((id) => id.startsWith('SesSendingPolicy'))).toBe(false);
  });

  it('sends the Spanish templates without a Custom message trigger', () => {
    // Cognito takes a trigger's email only with DEVELOPER.
    const pool = Object.values(authTemplate.findResources('AWS::Cognito::UserPool'))[0] as {
      Properties: { LambdaConfig?: Record<string, unknown> };
    };
    expect(pool.Properties.LambdaConfig?.CustomMessage).toBeUndefined();
    authTemplate.hasResourceProperties('AWS::Cognito::UserPool', {
      VerificationMessageTemplate: Match.objectLike({
        DefaultEmailOption: 'CONFIRM_WITH_CODE',
        EmailSubject: 'Tu código de Transport',
        EmailMessage: Match.stringLikeRegexp('\\{####\\}'),
      }),
      AdminCreateUserConfig: Match.objectLike({
        InviteMessageTemplate: Match.objectLike({
          EmailMessage: Match.stringLikeRegexp('\\{username\\}[\\s\\S]*\\{####\\}'),
          SMSMessage: Match.stringLikeRegexp('\\{username\\}.*\\{####\\}'),
        }),
      }),
    });
  });
});

describe('with SES_DOMAIN, before the identity is verified', () => {
  const { app, authTemplate, email } = build('staging', { sesDomain: DOMAIN });
  if (!(email instanceof Stack)) throw new Error('no email stack');
  const template = Template.fromStack(email);

  it('creates the domain identity with Easy DKIM and its own MAIL FROM', () => {
    template.hasResourceProperties('AWS::SES::EmailIdentity', {
      EmailIdentity: DOMAIN,
      DkimAttributes: { SigningEnabled: true },
      DkimSigningAttributes: { NextSigningKeyLength: 'RSA_2048_BIT' },
      MailFromAttributes: {
        MailFromDomain: `mail.${DOMAIN}`,
        BehaviorOnMxFailure: 'USE_DEFAULT_VALUE',
      },
      FeedbackAttributes: { EmailForwardingEnabled: false },
      ConfigurationSetAttributes: { ConfigurationSetName: Match.anyValue() },
    });
  });

  it('sends with TLS and suppresses bounced and complaining addresses', () => {
    template.hasResourceProperties('AWS::SES::ConfigurationSet', {
      Name: EMAIL_CONFIGURATION_SET,
      DeliveryOptions: { TlsPolicy: 'REQUIRE' },
      ReputationOptions: { ReputationMetricsEnabled: true },
      SuppressionOptions: { SuppressedReasons: ['BOUNCE', 'COMPLAINT'] },
    });
  });

  it('publishes bounces and complaints to an encrypted topic that only SES and alarms of the account use', () => {
    template.hasResourceProperties('AWS::SES::ConfigurationSetEventDestination', {
      EventDestination: Match.objectLike({
        Enabled: true,
        MatchingEventTypes: ['bounce', 'complaint'],
        SnsDestination: { TopicARN: Match.anyValue() },
      }),
    });
    template.hasResourceProperties('AWS::SNS::Topic', { KmsMasterKeyId: Match.anyValue() });
    template.hasResourceProperties('AWS::KMS::Key', { EnableKeyRotation: true });
    const policy = JSON.stringify(template.findResources('AWS::SNS::TopicPolicy'));
    expect(policy).toContain('ses.amazonaws.com');
    expect(policy).toMatch(/configuration-set\/",\{"Ref":"ConfigurationSet/u);
    expect(policy).toContain('aws:SecureTransport');
  });

  it('alarms on the bounce and complaint rates', () => {
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      Namespace: 'AWS/SES',
      MetricName: 'Reputation.BounceRate',
      Threshold: EMAIL_ALARM_THRESHOLDS.bounceRate,
      AlarmActions: [Match.anyValue()],
    });
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      Namespace: 'AWS/SES',
      MetricName: 'Reputation.ComplaintRate',
      Threshold: EMAIL_ALARM_THRESHOLDS.complaintRate,
    });
  });

  it('prints the DNS records Mateo publishes', () => {
    const outputs = Object.keys(template.findOutputs('*'));
    for (const name of [
      'DkimRecord1Name',
      'DkimRecord3Value',
      'MailFromMxValue',
      'MailFromSpfValue',
      'DmarcName',
      'DmarcValue',
    ]) {
      expect(outputs).toContain(name);
    }
    template.hasOutput('DmarcName', { Value: `_dmarc.${DOMAIN}` });
    template.hasOutput('MailFromSpfValue', { Value: 'v=spf1 include:amazonses.com ~all' });
  });

  it('leaves Cognito on its own sender until SES is ready', () => {
    const pool = Object.values(authTemplate.findResources('AWS::Cognito::UserPool'))[0] as {
      Properties: Record<string, unknown>;
    };
    expect(pool.Properties.EmailConfiguration).toBeUndefined();
  });

  it('passes cdk-nag', () => {
    expect(validationViolations(app)).toEqual([]);
  });
});

describe('with SES_DOMAIN verified and out of the sandbox', () => {
  for (const stage of ['staging', 'production'] as const) {
    const { app, auth, authTemplate, email } = build(stage, {
      sesDomain: DOMAIN,
      sesReady: 'true',
    });

    it(`${stage}: Cognito sends as no-reply@ the domain through the configuration set`, () => {
      authTemplate.hasResourceProperties('AWS::Cognito::UserPool', {
        EmailConfiguration: {
          EmailSendingAccount: 'DEVELOPER',
          From: `Transport <no-reply@${DOMAIN}>`,
          ConfigurationSet: EMAIL_CONFIGURATION_SET,
          SourceArn: {
            'Fn::Join': ['', Match.arrayWith([Match.stringLikeRegexp(`identity/${DOMAIN}$`)])],
          },
        },
      });
    });

    it(`${stage}: picks the email of each event with the Custom message trigger`, () => {
      authTemplate.hasResourceProperties('AWS::Cognito::UserPool', {
        LambdaConfig: Match.objectLike({
          CustomMessage: { 'Fn::GetAtt': [Match.stringLikeRegexp('^CustomMessage'), 'Arn'] },
        }),
      });
    });

    it(`${stage}: only this user pool of this account may send as the domain`, () => {
      const resources = authTemplate.findResources('Custom::AWS');
      const policy = Object.entries(resources).find(([id]) => id.startsWith('SesSendingPolicy'));
      expect(policy).toBeDefined();
      const create = JSON.stringify((policy?.[1] as { Properties: unknown }).Properties);
      expect(create).toContain('PutIdentityPolicy');
      expect(create).toContain('email.cognito-idp.amazonaws.com');
      expect(create).toContain('aws:SourceAccount');
      expect(create).toContain('aws:SourceArn');
      expect(create).not.toMatch(/"Principal\\?":\s*\\?"\*/u);
      // The custom resource may only change this identity's policy.
      const statements = JSON.stringify(authTemplate.findResources('AWS::IAM::Policy'));
      expect(statements).toContain('ses:PutIdentityPolicy');
      expect(statements).toMatch(new RegExp(`identity/${DOMAIN.replace('.', '\\.')}`, 'u'));
      expect(statements).not.toContain('"ses:*"');
    });

    it(`${stage}: deploys TransportAuth after TransportEmail and passes cdk-nag`, () => {
      expect(email).toBeInstanceOf(EmailStack);
      expect(auth.dependencies.map((s) => s.stackName)).toContain(EMAIL_STACK_ID);
      expect(validationViolations(app)).toEqual([]);
    });
  }
});
