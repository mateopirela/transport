import { Stack } from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import { describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { STAGES, resolveStageConfig } from './config.js';
import * as registry from './stacks/registry.js';
import type { StackFactory } from './stacks/types.js';
import { testApp, validationViolations } from './test-utils.js';

describe('buildApp', () => {
  for (const stage of STAGES) {
    it(`synthesizes ${stage} with no cdk-nag findings`, () => {
      const app = testApp();
      const { stacks } = buildApp(app, resolveStageConfig(stage));
      expect(() => app.synth()).not.toThrow();
      expect(validationViolations(app)).toEqual([]);
      expect(stacks[0]?.stackName).toBe('TransportNetwork');
      for (const stack of stacks) {
        expect(stack.region).toBe('us-east-1');
        expect(stack.terminationProtection).toBe(stage === 'production');
        expect(stack.tags.tagValues()).toMatchObject({ project: 'transport', stage });
      }
    });
  }

  it('deploys TransportAuth after TransportSms, whose SSM parameters it reads', () => {
    const app = testApp();
    const { stacks } = buildApp(app, resolveStageConfig('staging'));
    app.synth();
    const auth = stacks.find((s) => s.stackName === 'TransportAuth');
    expect(auth?.dependencies.map((s) => s.stackName)).toContain('TransportSms');
  });

  it('creates the stacks of every registered block', () => {
    const app = testApp();
    const extra: StackFactory = (scope, { env, network }) => {
      const stack = new Stack(scope, 'TransportExample', { env });
      new ec2.SecurityGroup(stack, 'Sg', { vpc: network.vpc, allowAllOutbound: false });
      return stack;
    };
    const { stacks } = buildApp(app, resolveStageConfig('staging'), { extra });
    expect(stacks.map((s) => s.stackName)).toEqual(['TransportNetwork', 'TransportExample']);
    expect(() => app.synth()).not.toThrow();
  });

  it('fails synthesis when a stack breaks a cdk-nag rule', () => {
    const app = testApp();
    const insecure: StackFactory = (scope, { env, network }) => {
      const stack = new Stack(scope, 'TransportInsecure', { env });
      const sg = new ec2.SecurityGroup(stack, 'Open', { vpc: network.vpc });
      sg.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(5432));
      return [stack];
    };
    buildApp(app, resolveStageConfig('staging'), { insecure });
    expect(() => app.synth()).toThrow();
    expect(validationViolations(app)).toContain('AwsSolutions:AwsSolutions-EC23:error');
  });

  it('only registers stack factories', () => {
    for (const factory of Object.values(registry as Record<string, unknown>)) {
      expect(typeof factory).toBe('function');
    }
  });
});
