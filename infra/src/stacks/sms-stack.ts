import { createHash } from 'node:crypto';
import { Aws, CustomResource, Duration, Stack, Validations, type StackProps } from 'aws-cdk-lib';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as actions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as smsvoice from 'aws-cdk-lib/aws-smsvoice';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import * as cr from 'aws-cdk-lib/custom-resources';
import type { Construct } from 'constructs';
import type { Stage, StageConfig } from '../config.js';
import { PROTECT_RULES_HANDLER, SMS_DESTINATION_COUNTRY } from './sms-protect-rules.js';
import type { StackFactory } from './types.js';

/**
 * What changes between staging and production for SMS (AWS3). It lives here
 * and not in config.ts so the AWS blocks never edit the same lines.
 */
export interface SmsSettings {
  /**
   * The account's monthly SMS spend limit Mateo asks AWS for, in US dollars
   * (docs/release.md §7.4). A new account starts at US$1 and cannot send past
   * it; the alarms below warn at half and at 90 % of this figure.
   */
  readonly monthlySpendLimitUsd: number;
  /** Message parts in one hour that raise the volume alarm (SMS pumping). */
  readonly hourlyMessagePartsAlarm: number;
  /**
   * Sender ID shown in Mexico ("FULMIS"), or undefined until Mateo decides to
   * request one (docs/plan-aws.md §5). Mexico takes sender IDs without a
   * registration form; short codes are the other option and are bought apart.
   */
  readonly senderId?: string;
}

export const SMS_SETTINGS: Record<Stage, SmsSettings> = {
  staging: { monthlySpendLimitUsd: 10, hourlyMessagePartsAlarm: 30 },
  production: { monthlySpendLimitUsd: 50, hourlyMessagePartsAlarm: 200 },
};

/** Name of the configuration set every verification SMS goes through. */
export const SMS_CONFIGURATION_SET = 'transport-verification';

/** SSM parameters other blocks read (Cognito in AWS7, the Supabase hook today). */
export const SMS_PARAMETERS = {
  configurationSet: '/transport/sms/configuration-set',
  protectConfigurationId: '/transport/sms/protect-configuration-id',
  alarmTopicArn: '/transport/sms/alarm-topic-arn',
  sendPolicyArn: '/transport/sms/send-policy-arn',
} as const;

export interface SmsStackProps extends StackProps {
  readonly config: StageConfig;
  readonly settings: SmsSettings;
}

/**
 * Verification SMS with AWS End User Messaging (AWS3, docs/plan-aws.md §8).
 *
 * - A protect configuration that only lets SMS reach Mexico: a leaked key
 *   cannot pump messages to expensive countries (toll fraud). A custom
 *   resource blocks every other country the service knows
 *   (sms-protect-rules.ts) before the configuration set exists.
 * - The configuration set `transport-verification`, tied to that protect
 *   configuration (and to the sender ID, once there is one).
 * - A send-only IAM user for the Supabase Send SMS Hook. CDK creates the user
 *   and its policy, never an access key: Mateo creates the key in the console
 *   and stores it in the secrets of the Edge Function (docs/release.md §7.4).
 *   The policy allows only `SendTextMessage` through this configuration set.
 * - Spend and volume alarms on an encrypted SNS topic.
 *
 * Cognito (AWS7) reads the names and ARNs from SSM.
 */
export class SmsStack extends Stack {
  readonly configurationSet: smsvoice.CfnConfigurationSet;
  readonly protectConfiguration: smsvoice.CfnProtectConfiguration;
  readonly protectRules: CustomResource;
  readonly sendPolicy: iam.ManagedPolicy;
  readonly sender: iam.User;
  readonly alarmTopic: sns.Topic;

  constructor(scope: Construct, id: string, props: SmsStackProps) {
    super(scope, id, props);
    const { config, settings } = props;
    const production = config.stage === 'production';

    // No CountryRuleSet here: the custom resource below owns the rules, so a
    // stack update never puts them back to the template's version.
    this.protectConfiguration = new smsvoice.CfnProtectConfiguration(this, 'Protect', {
      deletionProtectionEnabled: production,
    });
    this.protectRules = this.createProtectRules();

    const senderId = settings.senderId
      ? new smsvoice.CfnSenderId(this, 'SenderId', {
          senderId: settings.senderId,
          isoCountryCode: SMS_DESTINATION_COUNTRY,
          deletionProtectionEnabled: production,
        })
      : undefined;

    this.configurationSet = new smsvoice.CfnConfigurationSet(this, 'ConfigurationSet', {
      configurationSetName: SMS_CONFIGURATION_SET,
      protectConfigurationId: this.protectConfiguration.attrProtectConfigurationId,
      ...(senderId ? { defaultSenderId: settings.senderId } : {}),
    });
    if (senderId) this.configurationSet.addDependency(senderId);
    // Nothing can send through the configuration set before the countries
    // other than Mexico are blocked.
    this.configurationSet.node.addDependency(this.protectRules);

    // Resources SendTextMessage may name. The configuration set is always
    // there; a request without it is checked against "*" and is refused.
    const sendResources = [this.configurationSet.attrArn];
    if (senderId) sendResources.push(senderId.attrArn);

    this.sendPolicy = new iam.ManagedPolicy(this, 'SendPolicy', {
      description:
        'Send verification SMS through the transport-verification configuration set only',
      statements: [
        new iam.PolicyStatement({
          sid: 'SendVerificationSms',
          effect: iam.Effect.ALLOW,
          actions: ['sms-voice:SendTextMessage'],
          resources: sendResources,
        }),
      ],
    });

    const senders = new iam.Group(this, 'Senders', { managedPolicies: [this.sendPolicy] });
    this.sender = new iam.User(this, 'SupabaseSender', {
      // Under /transport/ so it is easy to tell apart from people.
      path: '/transport/',
      groups: [senders],
    });

    this.alarmTopic = this.createAlarmTopic();
    this.createAlarms(settings);

    const parameters: [keyof typeof SMS_PARAMETERS, string, string][] = [
      ['configurationSet', SMS_CONFIGURATION_SET, 'SMS configuration set (AWS3)'],
      [
        'protectConfigurationId',
        this.protectConfiguration.attrProtectConfigurationId,
        'SMS protect configuration that only allows Mexico (AWS3)',
      ],
      ['alarmTopicArn', this.alarmTopic.topicArn, 'SNS topic of the SMS alarms (AWS3)'],
      ['sendPolicyArn', this.sendPolicy.managedPolicyArn, 'Send-only SMS policy (AWS3)'],
    ];
    for (const [key, value, description] of parameters) {
      new ssm.StringParameter(this, `Param${key[0]?.toUpperCase()}${key.slice(1)}`, {
        parameterName: SMS_PARAMETERS[key],
        stringValue: value,
        description,
      });
    }
  }

  /**
   * Custom resource that blocks every country but Mexico on the protect
   * configuration and checks the result (sms-protect-rules.ts). Runs again
   * when the protect configuration or the handler changes.
   */
  private createProtectRules(): CustomResource {
    const protectArn = this.protectConfiguration.attrArn;
    const onEvent = new lambda.Function(this, 'ProtectRulesFunction', {
      description: 'Blocks every SMS destination country except Mexico (AWS3)',
      runtime: lambda.Runtime.NODEJS_24_X,
      handler: 'index.handler',
      code: lambda.Code.fromInline(PROTECT_RULES_HANDLER),
      timeout: Duration.minutes(2),
      memorySize: 256,
      logGroup: new logs.LogGroup(this, 'ProtectRulesLogs', {
        retention: logs.RetentionDays.ONE_MONTH,
      }),
    });
    onEvent.addToRolePolicy(
      new iam.PolicyStatement({
        sid: 'ProtectCountryRules',
        actions: [
          'sms-voice:GetProtectConfigurationCountryRuleSet',
          'sms-voice:UpdateProtectConfigurationCountryRuleSet',
        ],
        resources: [protectArn],
      }),
    );
    const provider = new cr.Provider(this, 'ProtectRulesProvider', {
      onEventHandler: onEvent,
      logGroup: new logs.LogGroup(this, 'ProtectRulesProviderLogs', {
        retention: logs.RetentionDays.ONE_MONTH,
      }),
    });
    const rules = new CustomResource(this, 'ProtectRules', {
      serviceToken: provider.serviceToken,
      resourceType: 'Custom::SmsProtectCountryRules',
      properties: {
        ProtectConfigurationId: this.protectConfiguration.attrProtectConfigurationId,
        AllowedCountry: SMS_DESTINATION_COUNTRY,
        // A new handler version runs again on the next deploy.
        HandlerVersion: createHash('sha256').update(PROTECT_RULES_HANDLER).digest('hex'),
      },
    });

    // cdk-nag findings of the custom resource, each with its reason.
    for (const scope of [onEvent, provider]) {
      Validations.of(scope).acknowledge({
        id: 'AwsSolutions::AwsSolutions-IAM4[Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole]',
        reason:
          'AWSLambdaBasicExecutionRole only lets the function write its own CloudWatch logs; CDK attaches it to every Lambda role it creates.',
      });
      Validations.of(scope).acknowledge({
        id: 'AwsSolutions::AwsSolutions-L1',
        reason:
          'Node.js 24 is the LTS runtime that ships the AWS SDK v3 the handler uses; the provider framework function uses the runtime CDK pins for it. Move both to Node.js 26 once its Lambda runtime is confirmed.',
      });
    }
    Validations.of(provider).acknowledge({
      id: `AwsSolutions::AwsSolutions-IAM5[Resource::<${this.getLogicalId(
        onEvent.node.defaultChild as lambda.CfnFunction,
      )}.Arn>:*]`,
      reason:
        'The provider framework may invoke the handler function and its versions (<arn>:*); CDK generates this statement and it names one function.',
    });
    return rules;
  }

  /** SNS topic of the alarms, encrypted with its own key (CloudWatch may use it). */
  private createAlarmTopic(): sns.Topic {
    const key = new kms.Key(this, 'AlarmTopicKey', {
      description: 'Encrypts the SNS topic of the SMS alarms (AWS3)',
      enableKeyRotation: true,
    });
    key.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: 'CloudWatchAlarmsPublish',
        principals: [new iam.ServicePrincipal('cloudwatch.amazonaws.com')],
        actions: ['kms:Decrypt', 'kms:GenerateDataKey*'],
        resources: ['*'],
        conditions: { StringEquals: { 'aws:SourceAccount': Aws.ACCOUNT_ID } },
      }),
    );
    const topic = new sns.Topic(this, 'AlarmTopic', {
      displayName: 'Transport SMS alarms',
      masterKey: key,
      enforceSSL: true,
    });
    // enforceSSL creates a topic policy, which replaces the default one: without
    // this allow SNS would reject what the alarms publish. Only alarms of this
    // account may publish.
    topic.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: 'CloudWatchAlarmsPublish',
        principals: [new iam.ServicePrincipal('cloudwatch.amazonaws.com')],
        actions: ['sns:Publish'],
        resources: [topic.topicArn],
        conditions: {
          StringEquals: { 'aws:SourceAccount': Aws.ACCOUNT_ID },
          ArnLike: {
            'aws:SourceArn': `arn:${Aws.PARTITION}:cloudwatch:${Aws.REGION}:${Aws.ACCOUNT_ID}:alarm:*`,
          },
        },
      }),
    );
    return topic;
  }

  private createAlarms(settings: SmsSettings): void {
    const action = new actions.SnsAction(this.alarmTopic);
    const spend = new cloudwatch.Metric({
      namespace: 'AWS/SMSVoice',
      metricName: 'TextMessageMonthlySpend',
      statistic: cloudwatch.Stats.MAXIMUM,
      period: Duration.minutes(5),
    });
    const alarms = [
      new cloudwatch.Alarm(this, 'SpendHalf', {
        alarmDescription: `SMS spend this month passed half of the US$${settings.monthlySpendLimitUsd} limit`,
        metric: spend,
        threshold: settings.monthlySpendLimitUsd * 0.5,
        evaluationPeriods: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }),
      new cloudwatch.Alarm(this, 'SpendNearLimit', {
        alarmDescription: `SMS spend this month passed 90 percent of the US$${settings.monthlySpendLimitUsd} limit: sending stops at the limit`,
        metric: spend,
        threshold: settings.monthlySpendLimitUsd * 0.9,
        evaluationPeriods: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }),
      new cloudwatch.Alarm(this, 'HourlyVolume', {
        alarmDescription: `More than ${settings.hourlyMessagePartsAlarm} SMS parts sent in one hour (possible SMS pumping)`,
        metric: new cloudwatch.Metric({
          namespace: 'AWS/SMSVoice',
          metricName: 'NumberOfTextMessagePartsSent',
          statistic: cloudwatch.Stats.SUM,
          period: Duration.hours(1),
        }),
        threshold: settings.hourlyMessagePartsAlarm,
        evaluationPeriods: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }),
      new cloudwatch.Alarm(this, 'BlockedByProtect', {
        alarmDescription:
          'SMS to countries other than Mexico were blocked in the last hour (a leaked key or a bug)',
        metric: new cloudwatch.Metric({
          namespace: 'AWS/SMSVoice',
          metricName: 'TextMessagesBlockedByProtect',
          statistic: cloudwatch.Stats.SUM,
          period: Duration.hours(1),
        }),
        threshold: 5,
        evaluationPeriods: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }),
    ];
    for (const alarm of alarms) alarm.addAlarmAction(action);
  }
}

/** Id of the SMS stack; TransportAuth (AWS7) deploys after it. */
export const SMS_STACK_ID = 'TransportSms';

export const smsStacks: StackFactory = (scope, { config, env }) =>
  new SmsStack(scope, SMS_STACK_ID, {
    env,
    config,
    settings: SMS_SETTINGS[config.stage],
    terminationProtection: config.stage === 'production',
    description:
      'Transport verification SMS: AWS End User Messaging, send-only IAM user and spend alarms (AWS3)',
  });
