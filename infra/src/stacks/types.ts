import type { Environment, Stack } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import type { StageConfig } from '../config.js';
import type { NetworkStack } from './network-stack.js';

/** What every block's stack receives from the app (src/app.ts). */
export interface StackContext {
  readonly config: StageConfig;
  /** Region only: the account is the one of the credentials that deploy. */
  readonly env: Environment;
  /** The base network (AWS1): VPC, isolated subnets and VPC endpoints. */
  readonly network: NetworkStack;
}

/**
 * A block's entry point: creates its stack(s) in `scope` (the CDK app) and
 * returns them. Stack ids are unique across the app, e.g. `TransportLocation`.
 */
export type StackFactory = (scope: Construct, context: StackContext) => Stack | readonly Stack[];
