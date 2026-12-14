import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { resolveStageConfig, type Stage } from '../config.js';
import { testApp } from '../test-utils.js';
import { INTERFACE_ENDPOINTS, VPC_CIDR } from './network-stack.js';

function networkTemplate(stage: Stage): Template {
  const { network } = buildApp(testApp(), resolveStageConfig(stage), {});
  return Template.fromStack(network);
}

function interfaceEndpoints(template: Template) {
  return Object.values(
    template.findResources('AWS::EC2::VPCEndpoint', {
      Properties: { VpcEndpointType: 'Interface' },
    }),
  ) as { Properties: { ServiceName: unknown; SubnetIds: unknown[]; PolicyDocument: unknown } }[];
}

describe('NetworkStack', () => {
  const staging = networkTemplate('staging');
  const production = networkTemplate('production');

  it('creates one VPC with DNS enabled', () => {
    staging.resourceCountIs('AWS::EC2::VPC', 1);
    staging.hasResourceProperties('AWS::EC2::VPC', {
      CidrBlock: VPC_CIDR,
      EnableDnsHostnames: true,
      EnableDnsSupport: true,
    });
  });

  it('has no NAT Gateway and no private route to the internet', () => {
    for (const template of [staging, production]) {
      template.resourceCountIs('AWS::EC2::NatGateway', 0);
      template.resourceCountIs('AWS::EC2::EIP', 0);
      // The only default routes go to the internet gateway (public subnets).
      const routes = Object.values(template.findResources('AWS::EC2::Route'));
      expect(routes).toHaveLength(2);
      for (const route of routes) {
        expect(route.Properties).toHaveProperty('GatewayId');
        expect(route.Properties).not.toHaveProperty('NatGatewayId');
      }
    }
  });

  it('spreads a public and an isolated subnet over two AZs', () => {
    staging.resourceCountIs('AWS::EC2::Subnet', 4);
    const subnets = Object.values(staging.findResources('AWS::EC2::Subnet'));
    for (const subnet of subnets) {
      // Nothing gets a public IP on launch, not even in the public subnets.
      expect(subnet.Properties.MapPublicIpOnLaunch).toBe(false);
    }
    const types = subnets.map(
      (s) =>
        (s.Properties.Tags as { Key: string; Value: string }[]).find(
          (t) => t.Key === 'aws-cdk:subnet-type',
        )?.Value,
    );
    expect(types.sort()).toEqual(['Isolated', 'Isolated', 'Public', 'Public']);
  });

  it('reaches S3 through a gateway endpoint', () => {
    staging.hasResourceProperties('AWS::EC2::VPCEndpoint', {
      VpcEndpointType: 'Gateway',
      ServiceName: Match.objectLike({
        'Fn::Join': ['', Match.arrayWith([Match.stringLikeRegexp('\\.s3$')])],
      }),
    });
  });

  it('creates an interface endpoint for each AWS service the platform uses', () => {
    const services = interfaceEndpoints(staging).map((e) =>
      JSON.stringify(e.Properties.ServiceName),
    );
    expect(services).toHaveLength(Object.keys(INTERFACE_ENDPOINTS).length);
    for (const suffix of ['secretsmanager', 'ecr.api', 'ecr.dkr', 'logs', 'sts']) {
      expect(services.some((s) => s.includes(`.${suffix}"`))).toBe(true);
    }
  });

  it('places interface endpoints in one AZ in staging and in two in production', () => {
    for (const endpoint of interfaceEndpoints(staging)) {
      expect(endpoint.Properties.SubnetIds).toHaveLength(1);
    }
    for (const endpoint of interfaceEndpoints(production)) {
      expect(endpoint.Properties.SubnetIds).toHaveLength(2);
    }
  });

  it('limits interface endpoints to principals of the same account', () => {
    for (const endpoint of interfaceEndpoints(staging)) {
      expect(endpoint.Properties.PolicyDocument).toEqual({
        Version: '2012-10-17',
        Statement: [
          {
            Effect: 'Allow',
            Principal: { AWS: '*' },
            Action: '*',
            Resource: '*',
            Condition: { StringEquals: { 'aws:PrincipalAccount': { Ref: 'AWS::AccountId' } } },
          },
        ],
      });
    }
  });

  it('allows only HTTPS from the VPC into the endpoints, and nothing out', () => {
    staging.hasResourceProperties('AWS::EC2::SecurityGroup', {
      GroupDescription: 'HTTPS from inside the VPC to the interface endpoints',
      SecurityGroupIngress: [
        Match.objectLike({ CidrIp: VPC_CIDR, IpProtocol: 'tcp', FromPort: 443, ToPort: 443 }),
      ],
      // CDK's placeholder rule when all outbound traffic is denied.
      SecurityGroupEgress: [Match.objectLike({ CidrIp: '255.255.255.255/32' })],
    });
  });

  it('logs all VPC traffic, longer in production', () => {
    staging.hasResourceProperties('AWS::EC2::FlowLog', { TrafficType: 'ALL' });
    staging.hasResourceProperties('AWS::Logs::LogGroup', { RetentionInDays: 30 });
    production.hasResourceProperties('AWS::Logs::LogGroup', { RetentionInDays: 365 });
    production.hasResource('AWS::Logs::LogGroup', { DeletionPolicy: 'Retain' });
  });

  it('strips every rule from the default security group', () => {
    staging.resourceCountIs('Custom::VpcRestrictDefaultSG', 1);
  });
});
