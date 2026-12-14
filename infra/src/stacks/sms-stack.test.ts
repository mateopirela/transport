import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { STAGES, resolveStageConfig, type Stage } from '../config.js';
import { testApp, validationViolations } from '../test-utils.js';
import { SMS_DESTINATION_COUNTRY } from './sms-protect-rules.js';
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

  it('only lets SMS reach Mexico, through a custom resource that owns the rules', () => {
    staging.resourceCountIs('AWS::SMSVOICE::ProtectConfiguration', 1);
    // No rules in the template: the service refused a fixed list.
    staging.hasResourceProperties('AWS::SMSVOICE::ProtectConfiguration', {
      CountryRuleSet: Match.absent(),
    });
    staging.resourceCountIs('Custom::SmsProtectCountryRules', 1);
    staging.hasResourceProperties('Custom::SmsProtectCountryRules', {
      ProtectConfigurationId: {
        'Fn::GetAtt': [Match.stringLikeRegexp('^Protect'), 'ProtectConfigurationId'],
      },
      AllowedCountry: SMS_DESTINATION_COUNTRY,
      HandlerVersion: Match.stringLikeRegexp('^[0-9a-f]{64}$'),
    });
    expect(SMS_DESTINATION_COUNTRY).toBe('MX');
  });

  it('creates the configuration set only after the other countries are blocked', () => {
    const [configurationSet] = Object.values(
      staging.findResources('AWS::SMSVOICE::ConfigurationSet'),
    );
    const rules = Object.keys(staging.findResources('Custom::SmsProtectCountryRules'));
    expect(configurationSet?.DependsOn).toEqual(expect.arrayContaining(rules));
  });

  it('lets the rules function touch only the country rules of this protect configuration', () => {
    const fn = Object.entries(staging.findResources('AWS::Lambda::Function')).find(([id]) =>
      id.startsWith('ProtectRulesFunction'),
    );
    expect(fn?.[1].Properties.Runtime).toBe('nodejs24.x');
    const statements = Object.values(staging.findResources('AWS::IAM::Policy')).flatMap(
      (p) => (p.Properties.PolicyDocument as { Statement: Statement[] }).Statement,
    );
    const sms = statements.filter((s) => JSON.stringify(s.Action).includes('sms-voice:'));
    expect(sms).toHaveLength(1);
    expect(sms[0]?.Action).toEqual([
      'sms-voice:GetProtectConfigurationCountryRuleSet',
      'sms-voice:UpdateProtectConfigurationCountryRuleSet',
    ]);
    expect(JSON.stringify(sms[0]?.Resource)).toMatch(/"Fn::GetAtt":\["Protect[0-9A-F]*","Arn"\]/);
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
      // No inline policy on the sender and no access key: Mateo creates the key.
      // (The only inline policies belong to the roles of the rules functions.)
      for (const policy of Object.values(template.findResources('AWS::IAM::Policy'))) {
        expect(policy.Properties.Users).toBeUndefined();
        expect(policy.Properties.Groups).toBeUndefined();
      }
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
