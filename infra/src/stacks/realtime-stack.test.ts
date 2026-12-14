import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { resolveStageConfig, type Stage } from '../config.js';
import { testApp, validationViolations } from '../test-utils.js';
import { apiStacks } from './api-stack.js';
import { authStacks } from './auth-stack.js';
import { databaseStacks } from './database-stack.js';
import {
  CHANNEL_NAMESPACES,
  REALTIME_PARAMETERS,
  RealtimeStack,
  realtimePublisherName,
  realtimeStacks,
} from './realtime-stack.js';
import type { StackFactory } from './types.js';

function build(stage: Stage, withUpstream = false) {
  const app = testApp();
  const factories: Record<string, StackFactory> = withUpstream
    ? { apiStacks, authStacks, databaseStacks, realtimeStacks }
    : { realtimeStacks };
  const { stacks } = buildApp(app, resolveStageConfig(stage), factories);
  const stack = stacks.find((s) => s instanceof RealtimeStack);
  if (!(stack instanceof RealtimeStack)) throw new Error('no realtime stack');
  return { app, stack, template: Template.fromStack(stack) };
}

interface Statement {
  Sid?: string;
  Effect: string;
  Action: string | string[];
  Resource: unknown;
}

describe('RealtimeStack', () => {
  const staging = build('staging');
  const production = build('production');

  it('synthesizes with no cdk-nag findings in both stages', () => {
    for (const { app } of [staging, production]) {
      app.synth();
      expect(validationViolations(app)).toEqual([]);
    }
  });

  it('connects and subscribes only through the Lambda authorizer and publishes only with IAM', () => {
    const { template } = staging;
    template.hasResourceProperties('AWS::AppSync::Api', {
      Name: 'transport-staging-realtime',
      EventConfig: Match.objectLike({
        AuthProviders: [
          Match.objectLike({
            AuthType: 'AWS_LAMBDA',
            LambdaAuthorizerConfig: Match.objectLike({
              AuthorizerResultTtlInSeconds: 60,
              IdentityValidationExpression:
                '^(Bearer )?[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$',
            }),
          }),
          { AuthType: 'AWS_IAM' },
        ],
        ConnectionAuthModes: [{ AuthType: 'AWS_LAMBDA' }],
        DefaultPublishAuthModes: [{ AuthType: 'AWS_IAM' }],
        DefaultSubscribeAuthModes: [{ AuthType: 'AWS_LAMBDA' }],
        LogConfig: Match.objectLike({ LogLevel: 'ERROR' }),
      }),
    });
    // No API key anywhere: nobody gets in without a user token or IAM.
    template.resourceCountIs('AWS::AppSync::ApiKey', 0);
    const namespaces = Object.values(template.findResources('AWS::AppSync::ChannelNamespace'));
    expect(
      namespaces.map((n) => (n as { Properties: { Name: string } }).Properties.Name).sort(),
    ).toEqual([...CHANNEL_NAMESPACES].sort());
    for (const namespace of namespaces) {
      expect((namespace as { Properties: Record<string, unknown> }).Properties).toMatchObject({
        PublishAuthModes: [{ AuthType: 'AWS_IAM' }],
        SubscribeAuthModes: [{ AuthType: 'AWS_LAMBDA' }],
      });
    }
  });

  it('lets only AppSync invoke the authorizer, which asks the data API', () => {
    const { template } = staging;
    template.hasResourceProperties('AWS::Lambda::Permission', {
      Action: 'lambda:InvokeFunction',
      Principal: 'appsync.amazonaws.com',
      SourceArn: { 'Fn::GetAtt': [Match.stringLikeRegexp('^EventApi'), 'ApiArn'] },
    });
    template.hasResourceProperties('AWS::Lambda::Function', {
      Description: Match.stringLikeRegexp('^Authorizes AppSync Events'),
      Environment: { Variables: Match.objectLike({ DATA_URL: Match.anyValue() }) },
    });
    template.hasParameter('*', {
      Type: 'AWS::SSM::Parameter::Value<String>',
      Default: '/transport/api/url',
    });
  });

  it('gives the publisher the fixed name and nothing but EventPublish on the namespaces', () => {
    for (const [stage, { template }] of [
      ['staging', staging],
      ['production', production],
    ] as const) {
      template.hasResourceProperties('AWS::Lambda::Function', {
        FunctionName: realtimePublisherName(stage),
      });
    }
    expect(realtimePublisherName('staging')).toBe('transport-staging-db-realtime-publisher');
    const policies = staging.template.findResources('AWS::IAM::Policy');
    const statements = Object.values(policies).flatMap(
      (p) =>
        (p as { Properties: { PolicyDocument: { Statement: Statement[] } } }).Properties
          .PolicyDocument.Statement,
    );
    const appsyncActions = statements
      .flatMap((s) => [s.Action].flat())
      .filter((a) => a.startsWith('appsync:'));
    expect(appsyncActions).toEqual(['appsync:EventPublish']);
    const publish = statements.find((s) => s.Sid === 'PublishSignals');
    expect(JSON.stringify(publish?.Resource)).not.toContain('/*');
    staging.template.hasResourceProperties('AWS::Lambda::EventInvokeConfig', {
      MaximumRetryAttempts: 0,
    });
  });

  it('publishes the domains for the apps', () => {
    for (const name of Object.values(REALTIME_PARAMETERS)) {
      staging.template.hasResourceProperties('AWS::SSM::Parameter', { Name: name });
    }
  });

  it('deploys after the data API it reads', () => {
    const { app, stack } = build('staging', true);
    app.synth();
    expect(stack.dependencies.map((d) => d.stackName)).toContain('TransportApi');
  });
});
