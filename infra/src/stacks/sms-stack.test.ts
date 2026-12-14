import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { STAGES, resolveStageConfig, type Stage } from '../config.js';
import { testApp, validationViolations } from '../test-utils.js';
import { SMS_BLOCKED_COUNTRIES, SMS_DESTINATION_COUNTRY } from './sms-countries.js';
import {
  SMS_CONFIGURATION_SET,
  SMS_PARAMETERS,
  SMS_SETTINGS,
  SmsStack,
  smsStacks,
  type SmsSettings,
} from './sms-stack.js';

function smsTemplate(stage: Stage, settings?: SmsSettings) {
  const app = testApp();
  const factory = settings
    ? {
        sms: ((scope, { config, env }) =>
          new SmsStack(scope, 'TransportSms', { env, config, settings })) as typeof smsStacks,
      }
    : { sms: smsStacks };
  const { stacks } = buildApp(app, resolveStageConfig(stage), factory);
  const stack = stacks.find((s) => s.stackName === 'TransportSms');
  if (!stack) throw new Error('TransportSms not created');
  return { app, template: Template.fromStack(stack) };
}

interface Statement {
  Effect: string;
  Action: unknown;
  Resource: unknown;
}

function policyStatements(template: Template): Statement[] {
  return Object.values(template.findResources('AWS::IAM::ManagedPolicy')).flatMap(
    (p) => (p.Properties.PolicyDocument as { Statement: Statement[] }).Statement,
  );
}

describe('SmsStack', () => {
  const staging = smsTemplate('staging').template;
  const production = smsTemplate('production').template;

  it('only lets SMS reach Mexico', () => {
    staging.resourceCountIs('AWS::SMSVOICE::ProtectConfiguration', 1);
    const [protect] = Object.values(staging.findResources('AWS::SMSVOICE::ProtectConfiguration'));
    const rules = (
      protect?.Properties.CountryRuleSet as {
        SMS: { CountryCode: string; ProtectStatus: string }[];
      }
    ).SMS;
    const allowed = rules.filter((r) => r.ProtectStatus !== 'BLOCK').map((r) => r.CountryCode);
    expect(allowed).toEqual([SMS_DESTINATION_COUNTRY]);
    expect(rules.filter((r) => r.ProtectStatus === 'BLOCK')).toHaveLength(
      SMS_BLOCKED_COUNTRIES.length,
    );
    // The countries where SMS pumping is most expensive stay blocked.
    for (const country of ['US', 'GB', 'RU', 'ID', 'NG', 'PK']) {
      expect(rules).toContainEqual({ CountryCode: country, ProtectStatus: 'BLOCK' });
    }
  });

  it('keeps a clean list of blocked countries', () => {
    expect(new Set(SMS_BLOCKED_COUNTRIES).size).toBe(SMS_BLOCKED_COUNTRIES.length);
    expect(SMS_BLOCKED_COUNTRIES).not.toContain(SMS_DESTINATION_COUNTRY);
    for (const code of SMS_BLOCKED_COUNTRIES) expect(code).toMatch(/^[A-Z]{2}$/);
  });

  it('sends through one configuration set tied to the protect configuration', () => {
    staging.resourceCountIs('AWS::SMSVOICE::ConfigurationSet', 1);
    staging.hasResourceProperties('AWS::SMSVOICE::ConfigurationSet', {
      ConfigurationSetName: SMS_CONFIGURATION_SET,
      ProtectConfigurationId: {
        'Fn::GetAtt': [Match.stringLikeRegexp('^Protect'), 'ProtectConfigurationId'],
      },
      // No event destination: SMS events carry the phone number.
      EventDestinations: Match.absent(),
    });
  });

  it('has no sender ID until one is configured', () => {
    staging.resourceCountIs('AWS::SMSVOICE::SenderId', 0);
    production.resourceCountIs('AWS::SMSVOICE::SenderId', 0);
    staging.hasResourceProperties('AWS::SMSVOICE::ConfigurationSet', {
      DefaultSenderId: Match.absent(),
    });
  });

  it('with a sender ID, sends with it and lets the sender use it', () => {
    const { template } = smsTemplate('staging', { ...SMS_SETTINGS.staging, senderId: 'FULMIS' });
    template.hasResourceProperties('AWS::SMSVOICE::SenderId', {
      SenderId: 'FULMIS',
      IsoCountryCode: 'MX',
    });
    template.hasResourceProperties('AWS::SMSVOICE::ConfigurationSet', {
      DefaultSenderId: 'FULMIS',
    });
    const [statement] = policyStatements(template);
    const resources = statement?.Resource as { 'Fn::GetAtt': [string, string] }[];
    expect(resources.map((r) => r['Fn::GetAtt'][0].replace(/[0-9A-F]{8}$/u, ''))).toEqual([
      'ConfigurationSet',
      'SenderId',
    ]);
  });

  it('gives the Supabase sender SendTextMessage on the configuration set and nothing else', () => {
    for (const template of [staging, production]) {
      const statements = policyStatements(template);
      expect(statements).toHaveLength(1);
      const [statement] = statements;
      expect(statement?.Effect).toBe('Allow');
      expect(statement?.Action).toBe('sms-voice:SendTextMessage');
      const resources = JSON.stringify(statement?.Resource);
      expect(resources).not.toContain('"*"');
      expect(resources).toContain('ConfigurationSet');
      // No inline policies and no access key: Mateo creates the key.
      template.resourceCountIs('AWS::IAM::Policy', 0);
      template.resourceCountIs('AWS::IAM::AccessKey', 0);
      template.resourceCountIs('AWS::IAM::User', 1);
      template.hasResourceProperties('AWS::IAM::User', {
        Path: '/transport/',
        Policies: Match.absent(),
        ManagedPolicyArns: Match.absent(),
        LoginProfile: Match.absent(),
      });
      template.hasResourceProperties('AWS::IAM::Group', {
        ManagedPolicyArns: [{ Ref: Match.stringLikeRegexp('^SendPolicy') }],
      });
    }
  });

  it('warns at half and at 90 percent of the monthly spend limit', () => {
    for (const stage of STAGES) {
      const { template } = smsTemplate(stage);
      const limit = SMS_SETTINGS[stage].monthlySpendLimitUsd;
      for (const threshold of [limit * 0.5, limit * 0.9]) {
        template.hasResourceProperties('AWS::CloudWatch::Alarm', {
          Namespace: 'AWS/SMSVoice',
          MetricName: 'TextMessageMonthlySpend',
          Statistic: 'Maximum',
          Threshold: threshold,
          AlarmActions: [{ Ref: Match.stringLikeRegexp('^AlarmTopic') }],
        });
      }
    }
    expect(SMS_SETTINGS.staging.monthlySpendLimitUsd).toBeLessThanOrEqual(10);
    expect(SMS_SETTINGS.staging.monthlySpendLimitUsd).toBeLessThan(
      SMS_SETTINGS.production.monthlySpendLimitUsd,
    );
  });

  it('alarms on the hourly volume and on messages blocked by Protect', () => {
    staging.hasResourceProperties('AWS::CloudWatch::Alarm', {
      MetricName: 'NumberOfTextMessagePartsSent',
      Statistic: 'Sum',
      Period: 3600,
      Threshold: SMS_SETTINGS.staging.hourlyMessagePartsAlarm,
    });
    staging.hasResourceProperties('AWS::CloudWatch::Alarm', {
      MetricName: 'TextMessagesBlockedByProtect',
      Statistic: 'Sum',
    });
    staging.resourceCountIs('AWS::CloudWatch::Alarm', 4);
  });

  it('encrypts the alarm topic with a rotated key and requires TLS', () => {
    staging.hasResourceProperties('AWS::SNS::Topic', {
      KmsMasterKeyId: { 'Fn::GetAtt': [Match.stringLikeRegexp('^AlarmTopicKey'), 'Arn'] },
    });
    staging.hasResourceProperties('AWS::KMS::Key', { EnableKeyRotation: true });
    staging.hasResourceProperties('AWS::SNS::TopicPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Deny',
            Condition: { Bool: { 'aws:SecureTransport': 'false' } },
          }),
        ]),
      },
    });
  });

  it('lets only the alarms of this account publish to the alarm topic', () => {
    staging.hasResourceProperties('AWS::SNS::TopicPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Allow',
            Principal: { Service: 'cloudwatch.amazonaws.com' },
            Action: 'sns:Publish',
            Condition: {
              StringEquals: { 'aws:SourceAccount': { Ref: 'AWS::AccountId' } },
              ArnLike: { 'aws:SourceArn': Match.anyValue() },
            },
          }),
        ]),
      },
    });
  });

  it('publishes the names Cognito (AWS7) needs in SSM', () => {
    for (const name of Object.values(SMS_PARAMETERS)) {
      staging.hasResourceProperties('AWS::SSM::Parameter', { Name: name, Type: 'String' });
    }
    staging.hasResourceProperties('AWS::SSM::Parameter', {
      Name: SMS_PARAMETERS.configurationSet,
      Value: SMS_CONFIGURATION_SET,
    });
  });

  it('protects the production resources from deletion', () => {
    production.hasResourceProperties('AWS::SMSVOICE::ProtectConfiguration', {
      DeletionProtectionEnabled: true,
    });
    staging.hasResourceProperties('AWS::SMSVOICE::ProtectConfiguration', {
      DeletionProtectionEnabled: false,
    });
  });

  it('synthesizes with no cdk-nag findings, with and without a sender ID', () => {
    for (const settings of [undefined, { ...SMS_SETTINGS.production, senderId: 'FULMIS' }]) {
      const { app } = smsTemplate('production', settings);
      expect(() => app.synth()).not.toThrow();
      expect(validationViolations(app)).toEqual([]);
    }
  });
});
