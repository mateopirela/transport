import { Tags, Validations, type App, type Stack } from 'aws-cdk-lib';
import { AwsSolutionsChecks } from 'cdk-nag';
import type { StageConfig } from './config.js';
import { NetworkStack } from './stacks/network-stack.js';
import * as registry from './stacks/registry.js';
import type { StackContext, StackFactory } from './stacks/types.js';

// Compile-time check: everything the registry exports is a StackFactory.
const registeredFactories: Record<string, StackFactory> = registry;

export interface TransportApp {
  readonly network: NetworkStack;
  /** Every stack of the app, the network first. */
  readonly stacks: readonly Stack[];
}

/**
 * Builds every stack of the platform for one stage. The cdk-nag checks
 * (AwsSolutions) run on all of them: an error fails `cdk synth` and
 * `cdk deploy`, and `--strict` (CI and deploy-aws.yml) also fails on warnings.
 */
export function buildApp(
  app: App,
  config: StageConfig,
  factories: Readonly<Record<string, StackFactory>> = registeredFactories,
): TransportApp {
  const env = { region: config.region };
  const terminationProtection = config.stage === 'production';

  const network = new NetworkStack(app, 'TransportNetwork', {
    env,
    config,
    terminationProtection,
    description: 'Transport base network: VPC without NAT Gateway and VPC endpoints (AWS1)',
  });

  const context: StackContext = { config, env, network };
  const stacks: Stack[] = [network];
  for (const factory of Object.values(factories)) {
    const created = factory(app, context);
    stacks.push(...(Array.isArray(created) ? created : [created]));
  }

  Tags.of(app).add('project', 'transport');
  Tags.of(app).add('stage', config.stage);
  Tags.of(app).add('managed-by', 'cdk');
  Validations.of(app).addPlugins(new AwsSolutionsChecks(app, { verbose: true }));

  return { network, stacks };
}
