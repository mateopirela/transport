// Reserved concurrency of the Lambda functions that users reach (AWS15,
// docs/plan-aws.md §8). Reserved concurrency is both a floor and a ceiling
// for one function: a flood on one URL cannot take the whole account's
// concurrency from the others (sign-in triggers, realtime, the signer), and a
// function cannot open more connections to PostgREST and Aurora than this.
// It costs nothing.
//
// Lambda only lets an account reserve up to its concurrency limit minus 100
// (Lambda Developer Guide, "Configuring reserved concurrency"). Both accounts
// have the starting limit of 10 (`aws lambda get-account-settings`,
// 2026-12-14), so nothing can be reserved yet: a deployment that tried would
// fail. Each stage records its account's limit here; the reservations apply
// once Mateo raises the quota ("Concurrent executions", Service Quotas,
// release.md §7.11) and updates the number.

import type { CfnFunction, IFunction } from 'aws-cdk-lib/aws-lambda';
import type { Stage } from '../config.js';

/** Units Lambda keeps unreserved for every other function of the account. */
export const UNRESERVED_MINIMUM = 100;

/** The account's concurrent executions quota, per stage. */
export const ACCOUNT_CONCURRENCY: Record<Stage, number> = {
  staging: 10,
  production: 10,
};

/**
 * Reserved concurrency of each function, by its name in this platform. The
 * request functions answer in well under a second, so 20 concurrent
 * executions are ~20+ requests per second each, more than the pilot needs
 * (Concurrency = requests per second × seconds per request). The cron ones
 * run one at a time.
 */
export const RESERVED_CONCURRENCY: Readonly<Record<string, number>> = {
  // AWS9: Edge Functions (infra/functions/edge/catalog.ts).
  recommendations: 20,
  'redeem-invitation': 10,
  'shared-document-url': 10,
  'trip-route-path': 20,
  'issue-client-cfdi': 5,
  'validate-carrier-cfdi': 5,
  // Every minute; a run that overlaps the previous one is throttled and
  // Lambda retries it for maxEventAge (5 minutes).
  'dispatch-notifications': 2,
  'import-sat-lists': 1,
  // AWS6: URLs of every upload and download.
  'storage-signer': 20,
  // AWS10: every subscription and publication asks the authorizer.
  'realtime-authorizer': 20,
  'realtime-publisher': 5,
};

/** The total reserved by this platform. */
export function totalReserved(): number {
  return Object.values(RESERVED_CONCURRENCY).reduce((sum, value) => sum + value, 0);
}

/** True when the stage's account can hold every reservation at once. */
export function canReserve(stage: Stage, accountLimit = ACCOUNT_CONCURRENCY[stage]): boolean {
  return accountLimit - UNRESERVED_MINIMUM >= totalReserved();
}

/**
 * Sets the reserved concurrency of `fn` when the stage's account allows it.
 * Returns the value set, or undefined.
 */
export function reserveConcurrency(
  fn: IFunction,
  name: string,
  stage: Stage,
  accountLimit = ACCOUNT_CONCURRENCY[stage],
): number | undefined {
  const value = RESERVED_CONCURRENCY[name];
  if (value === undefined) throw new Error(`No reserved concurrency for ${name}`);
  if (!canReserve(stage, accountLimit)) return undefined;
  (fn.node.defaultChild as CfnFunction).reservedConcurrentExecutions = value;
  return value;
}
