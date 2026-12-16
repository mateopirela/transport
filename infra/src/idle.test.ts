import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { resolveStageConfig, STAGES } from './config.js';
import { testApp } from './test-utils.js';

// AWS30: while production stays on Supabase, deploy-aws.yml keeps only what it
// uses from AWS. These are the rules that keep the rest from coming back.

const workflow = readFileSync(
  fileURLToPath(new URL('../../.github/workflows/deploy-aws.yml', import.meta.url)),
  'utf8',
);
const needed = /^ {2}NEEDED_STACKS: (.*)$/mu.exec(workflow)?.[1]?.split(' ') ?? [];

/** What bills by the hour with nobody using it. */
const BILLED_BY_THE_HOUR = [
  'AWS::RDS::DBCluster',
  'AWS::RDS::DBInstance',
  'AWS::ECS::Service',
  'AWS::ElasticLoadBalancingV2::LoadBalancer',
  'AWS::EC2::NatGateway',
  'AWS::WAFv2::WebACL',
];

const template = (stacks: readonly Stack[], name: string) => {
  const stack = stacks.find((s) => s.stackName === name);
  if (!stack) throw new Error(`No stack ${name}`);
  return Template.fromStack(stack);
};

describe.each(STAGES)('%s switched off', (stage) => {
  const { stacks } = buildApp(testApp(), resolveStageConfig(stage, 'true'));

  it('keeps the maps and the SMS that production uses', () => {
    expect(needed).toContain('TransportLocation');
    expect(needed).toContain('TransportSms');
  });

  it('deploys nothing that bills by the hour', () => {
    for (const name of needed) {
      const t = template(stacks, name);
      for (const type of BILLED_BY_THE_HOUR) t.resourceCountIs(type, 0);
      const interfaces = t.findResources('AWS::EC2::VPCEndpoint', {
        Properties: { VpcEndpointType: 'Interface' },
      });
      expect(Object.keys(interfaces)).toEqual([]);
    }
  });

  it('leaves the maps and the SMS as they are with everything on', () => {
    const { stacks: all } = buildApp(testApp(), resolveStageConfig(stage));
    for (const name of ['TransportLocation', 'TransportSms']) {
      expect(template(stacks, name).toJSON()).toEqual(template(all, name).toJSON());
    }
  });
});

describe('deploy-aws.yml', () => {
  it('brings the whole platform back only with a manual run', () => {
    expect(workflow).toContain(
      "ALL_STACKS: ${{ github.event_name == 'workflow_dispatch' && inputs.stacks == 'all' }}",
    );
    const steps = workflow.split(/\n {6}- /u);
    for (const command of ['cdk deploy --all', 'cdk deploy TransportDatabase']) {
      const step = steps.find((s) => s.includes(command));
      expect(step).toContain("if: env.ALL_STACKS == 'true'");
    }
  });
});
