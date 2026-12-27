// The functions route and AWS WAF of the data API's CloudFront distribution
// (AWS15, docs/plan-aws.md §8). api-stack.ts uses these pieces; they live in
// their own file so the AWS blocks never edit the same lines.
//
//   viewer --HTTPS--> CloudFront + AWS WAF --+-- /rest/v1/*  --> PostgREST (AWS8)
//                                            +-- /functions/v1/<name> --> function URL
//                                                 (Edge Functions of AWS9, storage signer of AWS6)
//
// supabase-js builds the URL of an Edge Function as `<url>/functions/v1/<name>`
// (functions.invoke). With DATA_BACKEND=aws its URL is DATA_URL, this
// distribution, so the web and the app reach the Lambdas without a new
// variable (packages/shared/src/data-backend.ts sends `functions` there).

import { Fn, type Stack, Token } from 'aws-cdk-lib';
import * as wafv2 from 'aws-cdk-lib/aws-wafv2';
import type { Construct } from 'constructs';
import type { Stage } from '../config.js';
import { EDGE_FUNCTIONS } from '../../functions/edge/catalog.ts';
import { VIEWER_IP_HEADER } from '../../functions/edge/origin.ts';
import { FUNCTIONS_PARAMETERS } from './functions-stack.js';
import { STORAGE_PARAMETERS } from './storage-stack.js';

/** The path prefix of supabase-js functions.invoke. */
export const FUNCTIONS_PATH = '/functions/v1/';

export interface FunctionRoute {
  /** The name in the path: `/functions/v1/<name>`. */
  readonly name: string;
  /** SSM parameter with the function URL (written by its stack). */
  readonly urlParameter: string;
  /** SSM parameter with the ARN of the origin secret CloudFront sends. */
  readonly originSecretParameter: string;
  /** Seconds CloudFront waits for the answer (the function's timeout, 60 at most). */
  readonly readTimeoutSeconds: number;
}

/**
 * Every function a browser or the app calls: the URL functions of
 * infra/functions/edge/catalog.ts and the storage signer.
 */
export const FUNCTION_ROUTES: readonly FunctionRoute[] = [
  ...EDGE_FUNCTIONS.filter((spec) => spec.kind === 'url').map((spec) => ({
    name: spec.name,
    urlParameter: `${FUNCTIONS_PARAMETERS.urlPrefix}/${spec.name}/url`,
    originSecretParameter: FUNCTIONS_PARAMETERS.originSecretArn,
    readTimeoutSeconds: Math.min(60, spec.timeoutSeconds),
  })),
  {
    name: 'storage-signer',
    urlParameter: STORAGE_PARAMETERS.signerUrl,
    originSecretParameter: STORAGE_PARAMETERS.originSecretArn,
    readTimeoutSeconds: 10,
  },
];

/** `https://abc.lambda-url.us-east-1.on.aws/` -> `abc.lambda-url.us-east-1.on.aws`. */
export function functionUrlDomain(url: string): string {
  if (Token.isUnresolved(url)) return Fn.select(2, Fn.split('/', url));
  return new URL(url).host;
}

/**
 * Viewer request function of the function routes. CloudFront sets
 * `event.viewer.ip` itself; the function writes it into a header the viewer
 * cannot choose (it replaces any value sent), and the Lambda trusts it only
 * next to the origin secret (infra/functions/edge/origin.ts). Behind
 * CloudFront the source IP Lambda sees is an edge server, and
 * redeem-invitation keys its per-address limit on the viewer address.
 */
export const VIEWER_IP_FUNCTION = `function handler(event) {
  var request = event.request;
  request.headers['${VIEWER_IP_HEADER}'] = { value: event.viewer.ip };
  return request;
}`;

/** Limits of the web ACL, per stage. */
export interface EdgeProtectionSettings {
  /**
   * Requests per 5 minutes from one IP address with the same Authorization
   * header (one session on one network). Over it, 429 until the rate drops.
   */
  readonly perSessionLimit: number;
  /**
   * Requests per 5 minutes from one IP address, whatever the token. High on
   * purpose: the web's server (Amplify), the realtime authorizer and the
   * Lambdas call this API for many users from a few addresses, and mobile
   * carriers in Mexico put many phones behind one address (CGNAT).
   */
  readonly perIpLimit: number;
  /** Requests per 5 minutes to /functions/v1/* from one IP and session. */
  readonly functionsPerSessionLimit: number;
}

export const EDGE_PROTECTION_SETTINGS: Record<Stage, EdgeProtectionSettings> = {
  staging: { perSessionLimit: 1500, perIpLimit: 15000, functionsPerSessionLimit: 300 },
  production: { perSessionLimit: 1500, perIpLimit: 15000, functionsPerSessionLimit: 300 },
};

/** Rate-based rules count over this window (seconds). */
export const RATE_WINDOW_SECONDS = 300;

/**
 * Functions that receive a CFDI as multipart (XML and a PDF of up to 5 MB).
 * The common rule set would block their bodies (size and patterns in binary
 * PDF bytes), so it does not inspect these paths; the rate limits and the IP
 * reputation and bad inputs rules still apply.
 */
export const MULTIPART_FUNCTIONS = ['issue-client-cfdi', 'validate-carrier-cfdi'] as const;

/**
 * Rules of the common rule set that only count (metrics and sampled
 * requests, no block): legitimate traffic of this API is larger than their
 * limits. SizeRestrictions_BODY blocks bodies over 8 KB (PostgREST bulk
 * inserts, the CFDI uploads); SizeRestrictions_QUERYSTRING blocks query
 * strings over 2 KB (supabase-js puts filters such as `in.(…)` with dozens of
 * uuids and embedded selects in the query string).
 */
export const COUNTED_COMMON_RULES = ['SizeRestrictions_BODY', 'SizeRestrictions_QUERYSTRING'];

const visibility = (metricName: string): wafv2.CfnWebACL.VisibilityConfigProperty => ({
  cloudWatchMetricsEnabled: true,
  metricName,
  sampledRequestsEnabled: true,
});

const TOO_MANY_REQUESTS: wafv2.CfnWebACL.RuleActionProperty = {
  block: {
    customResponse: { responseCode: 429, customResponseBodyKey: 'too_many_requests' },
  },
};

const PER_SESSION_KEYS: wafv2.CfnWebACL.RateBasedStatementCustomKeyProperty[] = [
  { ip: {} },
  { header: { name: 'authorization', textTransformations: [{ priority: 0, type: 'NONE' }] } },
];

const pathStartsWith = (prefix: string): wafv2.CfnWebACL.StatementProperty => ({
  byteMatchStatement: {
    fieldToMatch: { uriPath: {} },
    positionalConstraint: 'STARTS_WITH',
    searchString: prefix,
    textTransformations: [{ priority: 0, type: 'NONE' }],
  },
});

const managedGroup = (
  name: string,
  priority: number,
  extra: Partial<wafv2.CfnWebACL.ManagedRuleGroupStatementProperty> = {},
  scopeDownStatement?: wafv2.CfnWebACL.StatementProperty,
): wafv2.CfnWebACL.RuleProperty => ({
  name,
  priority,
  overrideAction: { none: {} },
  statement: {
    managedRuleGroupStatement: {
      vendorName: 'AWS',
      name,
      ...extra,
      ...(scopeDownStatement ? { scopeDownStatement } : {}),
    },
  },
  visibilityConfig: visibility(name),
});

/**
 * The web ACL of the data API's distribution (scope CLOUDFRONT, which AWS WAF
 * only accepts in us-east-1). Rules, in order:
 *
 *   0. PerSession: rate limit per IP address and Authorization header.
 *   1. PerIp: rate limit per IP address (backstop for requests without a
 *      token, or with a new made-up one on every request).
 *   2. FunctionsPerSession: a lower rate limit for /functions/v1/*.
 *   3. AWSManagedRulesAmazonIpReputationList: addresses AWS sees attacking.
 *   4. AWSManagedRulesKnownBadInputsRuleSet: Log4j, Java deserialization…
 *   5. AWSManagedRulesCommonRuleSet (OWASP-style), with the body and query
 *      string size rules only counted (COUNTED_COMMON_RULES) and not on the
 *      multipart CFDI routes.
 *
 * Everything else is allowed: authorization stays in Postgres (RLS) and in
 * each function. About 950 WCU, under the 1,500 included in the price.
 */
export function createWebAcl(
  scope: Construct,
  id: string,
  stage: Stage,
  settings: EdgeProtectionSettings,
): wafv2.CfnWebACL {
  const region = (scope as Stack).region;
  if (!Token.isUnresolved(region) && region !== 'us-east-1') {
    throw new Error(`A CloudFront web ACL must be created in us-east-1, not ${region}`);
  }
  const multipart = MULTIPART_FUNCTIONS.map((name) => pathStartsWith(`${FUNCTIONS_PATH}${name}`));
  return new wafv2.CfnWebACL(scope, id, {
    name: `transport-${stage}-data-api`,
    // AWS WAF descriptions allow no colons or parentheses.
    description: 'Data API - PostgREST and the Lambda functions - AWS15',
    scope: 'CLOUDFRONT',
    defaultAction: { allow: {} },
    visibilityConfig: visibility(`transport-${stage}-data-api`),
    customResponseBodies: {
      too_many_requests: {
        contentType: 'APPLICATION_JSON',
        content: JSON.stringify({ error: 'too_many_requests' }),
      },
    },
    rules: [
      {
        name: 'PerSession',
        priority: 0,
        action: TOO_MANY_REQUESTS,
        statement: {
          rateBasedStatement: {
            aggregateKeyType: 'CUSTOM_KEYS',
            customKeys: PER_SESSION_KEYS,
            limit: settings.perSessionLimit,
            evaluationWindowSec: RATE_WINDOW_SECONDS,
          },
        },
        visibilityConfig: visibility('PerSession'),
      },
      {
        name: 'PerIp',
        priority: 1,
        action: TOO_MANY_REQUESTS,
        statement: {
          rateBasedStatement: {
            aggregateKeyType: 'IP',
            limit: settings.perIpLimit,
            evaluationWindowSec: RATE_WINDOW_SECONDS,
          },
        },
        visibilityConfig: visibility('PerIp'),
      },
      {
        name: 'FunctionsPerSession',
        priority: 2,
        action: TOO_MANY_REQUESTS,
        statement: {
          rateBasedStatement: {
            aggregateKeyType: 'CUSTOM_KEYS',
            customKeys: PER_SESSION_KEYS,
            limit: settings.functionsPerSessionLimit,
            evaluationWindowSec: RATE_WINDOW_SECONDS,
            scopeDownStatement: pathStartsWith(FUNCTIONS_PATH),
          },
        },
        visibilityConfig: visibility('FunctionsPerSession'),
      },
      managedGroup('AWSManagedRulesAmazonIpReputationList', 3),
      managedGroup('AWSManagedRulesKnownBadInputsRuleSet', 4),
      managedGroup(
        'AWSManagedRulesCommonRuleSet',
        5,
        {
          ruleActionOverrides: COUNTED_COMMON_RULES.map((name) => ({
            name,
            actionToUse: { count: {} },
          })),
        },
        { notStatement: { statement: { orStatement: { statements: multipart } } } },
      ),
    ],
  });
}
