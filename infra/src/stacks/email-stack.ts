import { Aws, CfnOutput, Duration, Stack, type StackProps } from 'aws-cdk-lib';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as actions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as ses from 'aws-cdk-lib/aws-ses';
import * as sns from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';
import { PLATFORM_NAME } from '../../../packages/shared/src/copy/brokered.ts';
import type { StageConfig } from '../config.js';
import type { StackFactory } from './types.js';

/**
 * Cognito emails through Amazon SES with the platform's own domain (AWS19).
 *
 * The domain is not decided yet (Mateo and JP). It arrives in the CDK
 * context, which deploy-aws.yml fills from the `SES_DOMAIN` variable of the
 * GitHub environment:
 *
 *   - `sesDomain` empty (the default): no stack. Cognito keeps sending with
 *     its own sender (COGNITO_DEFAULT, 50 emails a day) and nothing fails.
 *   - `sesDomain` set: this stack creates the SES domain identity (Easy DKIM,
 *     own MAIL FROM), a configuration set with bounce and complaint events
 *     to an encrypted SNS topic and reputation alarms. Its outputs are the
 *     DNS records Mateo publishes (docs/release.md §7.14).
 *   - `sesReady` true as well: Cognito switches to DEVELOPER with
 *     `no-reply@<domain>` (auth-stack.ts). deploy-aws.yml sets it only when
 *     SES says the identity is verified and the account is out of the SES
 *     sandbox, so a deployment never points Cognito at an identity it cannot
 *     send with (in the sandbox SES only delivers to verified addresses,
 *     which would cut sign-up and recovery for everyone else).
 */

/** Name of the configuration set every Cognito email goes through. */
export const EMAIL_CONFIGURATION_SET = 'transport-cognito-email';

/** Local part of the sender: `no-reply@<domain>`. */
export const EMAIL_FROM_LOCAL_PART = 'no-reply';

/** Name shown next to the sender. The platform has no final name yet (D25). */
export const EMAIL_FROM_NAME = PLATFORM_NAME;

/** Subdomain of the custom MAIL FROM (bounces return there; SPF aligns on it). */
export const MAIL_FROM_SUBDOMAIN = 'mail';

/** Id of the email stack; TransportAuth deploys after it when Cognito uses SES. */
export const EMAIL_STACK_ID = 'TransportEmail';

/**
 * Reputation alarms. SES reviews an account at a 5 % bounce rate or a 0.1 %
 * complaint rate and may pause it at 10 % and 0.5 % (SES developer guide,
 * "reputation metrics"): the alarms fire at the review levels.
 */
export const EMAIL_ALARM_THRESHOLDS = { bounceRate: 0.05, complaintRate: 0.001 } as const;

/** What the CDK context says about SES. */
export interface EmailSettings {
  /** The domain of `SES_DOMAIN`, lowercase; undefined while there is none. */
  readonly domain?: string;
  /** Cognito sends with SES (identity verified and out of the sandbox). */
  readonly ready: boolean;
}

// A host name with at least two labels, letters, digits and hyphens only.
const DOMAIN_PATTERN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/u;

/**
 * Reads `sesDomain` and `sesReady` from the CDK context. A malformed domain
 * fails the synthesis (a typo would otherwise create an identity nobody can
 * verify), and so does `sesReady` without a domain.
 */
export function resolveEmailSettings(scope: Construct): EmailSettings {
  const rawDomain: unknown = scope.node.tryGetContext('sesDomain');
  const rawReady: unknown = scope.node.tryGetContext('sesReady');
  const domain =
    typeof rawDomain === 'string' ? rawDomain.trim().toLowerCase().replace(/\.$/u, '') : '';
  const ready = rawReady === true || rawReady === 'true';
  if (rawDomain !== undefined && rawDomain !== null && typeof rawDomain !== 'string') {
    throw new Error('sesDomain must be a domain name, for example example.com.');
  }
  if (domain === '') {
    if (ready) throw new Error('sesReady needs sesDomain (the SES_DOMAIN variable).');
    return { ready: false };
  }
  if (!DOMAIN_PATTERN.test(domain)) {
    throw new Error(
      `sesDomain "${domain}" is not a domain name: use only the domain, for example example.com.`,
    );
  }
  return { domain, ready };
}

/** The sender address of a domain. */
export function emailFromAddress(domain: string): string {
  return `${EMAIL_FROM_LOCAL_PART}@${domain}`;
}

export interface EmailStackProps extends StackProps {
  readonly config: StageConfig;
  readonly domain: string;
}

export class EmailStack extends Stack {
  readonly identity: ses.EmailIdentity;
  readonly configurationSet: ses.ConfigurationSet;
  readonly eventsTopic: sns.Topic;

  constructor(scope: Construct, id: string, props: EmailStackProps) {
    super(scope, id, props);
    const { domain } = props;
    const mailFromDomain = `${MAIL_FROM_SUBDOMAIN}.${domain}`;

    this.configurationSet = new ses.ConfigurationSet(this, 'ConfigurationSet', {
      configurationSetName: EMAIL_CONFIGURATION_SET,
      // Codes and temporary passwords never travel in clear between servers.
      tlsPolicy: ses.ConfigurationSetTlsPolicy.REQUIRE,
      reputationMetrics: true,
      sendingEnabled: true,
      suppressionReasons: ses.SuppressionReasons.BOUNCES_AND_COMPLAINTS,
    });

    this.identity = new ses.EmailIdentity(this, 'DomainIdentity', {
      identity: ses.Identity.domain(domain),
      configurationSet: this.configurationSet,
      dkimSigning: true,
      dkimIdentity: ses.DkimIdentity.easyDkim(ses.EasyDkimSigningKeyLength.RSA_2048_BIT),
      mailFromDomain,
      // Until the MX of the MAIL FROM is published, SES sends with its own
      // MAIL FROM (amazonses.com) instead of refusing the email.
      mailFromBehaviorOnMxFailure: ses.MailFromBehaviorOnMxFailure.USE_DEFAULT_VALUE,
      // Bounces and complaints go to the configuration set's topic, not to
      // the sender's mailbox (no-reply has none).
      feedbackForwarding: false,
    });

    this.eventsTopic = this.createEventsTopic();
    new ses.ConfigurationSetEventDestination(this, 'BounceAndComplaintEvents', {
      configurationSet: this.configurationSet,
      destination: ses.EventDestination.snsTopic(this.eventsTopic),
      events: [ses.EmailSendingEvent.BOUNCE, ses.EmailSendingEvent.COMPLAINT],
    });
    this.createAlarms();

    // The DNS records Mateo publishes, in the order of docs/release.md §7.14.
    this.identity.dkimRecords.forEach((record, index) => {
      new CfnOutput(this, `DkimRecord${index + 1}Name`, {
        value: record.name,
        description: `CNAME ${index + 1} of 3 (DKIM): name`,
      });
      new CfnOutput(this, `DkimRecord${index + 1}Value`, {
        value: record.value,
        description: `CNAME ${index + 1} of 3 (DKIM): value`,
      });
    });
    new CfnOutput(this, 'MailFromMxName', { value: mailFromDomain, description: 'MX: name' });
    new CfnOutput(this, 'MailFromMxValue', {
      value: `10 feedback-smtp.${Aws.REGION}.amazonses.com`,
      description: 'MX: priority and value',
    });
    new CfnOutput(this, 'MailFromSpfName', {
      value: mailFromDomain,
      description: 'TXT (SPF): name',
    });
    new CfnOutput(this, 'MailFromSpfValue', {
      value: 'v=spf1 include:amazonses.com ~all',
      description: 'TXT (SPF): value',
    });
    new CfnOutput(this, 'DmarcName', {
      value: `_dmarc.${domain}`,
      description: 'TXT (DMARC): name',
    });
    new CfnOutput(this, 'DmarcValue', {
      // Start by observing; docs/release.md §7.14 says when to tighten it.
      value: 'v=DMARC1; p=none; adkim=r; aspf=r',
      description: 'TXT (DMARC): value, only if the domain has no DMARC record yet',
    });
    new CfnOutput(this, 'FromAddress', { value: emailFromAddress(domain) });
    new CfnOutput(this, 'EmailEventsTopicArn', { value: this.eventsTopic.topicArn });
  }

  /**
   * SNS topic of the bounce and complaint events and of the alarms, encrypted
   * with its own key. SES and CloudWatch of this account may use it.
   */
  private createEventsTopic(): sns.Topic {
    const key = new kms.Key(this, 'EventsTopicKey', {
      description: 'Encrypts the SNS topic of the Cognito email events and alarms (AWS19)',
      enableKeyRotation: true,
    });
    for (const [sid, service] of [
      ['SesEventsPublish', 'ses.amazonaws.com'],
      ['CloudWatchAlarmsPublish', 'cloudwatch.amazonaws.com'],
    ] as const) {
      key.addToResourcePolicy(
        new iam.PolicyStatement({
          sid,
          principals: [new iam.ServicePrincipal(service)],
          actions: ['kms:Decrypt', 'kms:GenerateDataKey*'],
          resources: ['*'],
          conditions: { StringEquals: { 'aws:SourceAccount': Aws.ACCOUNT_ID } },
        }),
      );
    }
    const topic = new sns.Topic(this, 'EventsTopic', {
      displayName: 'Transport email bounces, complaints and alarms',
      masterKey: key,
      enforceSSL: true,
    });
    // enforceSSL replaces the default topic policy. The SES statement is the
    // one ConfigurationSetEventDestination adds (this configuration set only);
    // this one lets only this account's alarms publish.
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

  /** Account reputation in SES (AWS/SES): the alarms fire at the review levels. */
  private createAlarms(): void {
    const action = new actions.SnsAction(this.eventsTopic);
    const reputation = (metricName: string) =>
      new cloudwatch.Metric({
        namespace: 'AWS/SES',
        metricName,
        statistic: cloudwatch.Stats.MAXIMUM,
        period: Duration.hours(1),
      });
    const alarms = [
      new cloudwatch.Alarm(this, 'BounceRate', {
        alarmDescription: `SES bounce rate at or above ${EMAIL_ALARM_THRESHOLDS.bounceRate * 100} percent: SES reviews the account at 5 and may pause it at 10`,
        metric: reputation('Reputation.BounceRate'),
        threshold: EMAIL_ALARM_THRESHOLDS.bounceRate,
        evaluationPeriods: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }),
      new cloudwatch.Alarm(this, 'ComplaintRate', {
        alarmDescription: `SES complaint rate at or above ${EMAIL_ALARM_THRESHOLDS.complaintRate * 100} percent: SES reviews the account at 0.1 and may pause it at 0.5`,
        metric: reputation('Reputation.ComplaintRate'),
        threshold: EMAIL_ALARM_THRESHOLDS.complaintRate,
        evaluationPeriods: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }),
    ];
    for (const alarm of alarms) alarm.addAlarmAction(action);
  }
}

/** AWS19 · SES for the Cognito emails: nothing until `SES_DOMAIN` has a domain. */
export const emailStacks: StackFactory = (scope, { config, env }) => {
  const { domain } = resolveEmailSettings(scope);
  if (!domain) return [];
  return new EmailStack(scope, EMAIL_STACK_ID, {
    env,
    config,
    domain,
    terminationProtection: config.stage === 'production',
    description:
      'Transport Cognito emails: SES domain identity, configuration set and bounce alarms (AWS19)',
  });
};
