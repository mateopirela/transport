// Runs an Edge Function's handler.ts on AWS Lambda (AWS9, docs/plan-aws.md §3).
//
// The handlers in supabase/functions/<name>/handler.ts already take their
// runtime as arguments (`env`, `fetch`, `log`) and speak the web Request and
// Response, which Node.js 24+ has natively. This file is the thin layer that
// the Deno `index.ts` files are on Supabase: it turns the Lambda event into a
// Request, calls the same handler wrapped in the same observe() (request id,
// structured log line, JSON 500 on an unexpected error) and turns the Response
// back into the Lambda result. No rule of any function lives here.
//
// Two kinds of function:
//
//   * `url`: browsers and the app call it through the data API's CloudFront
//     distribution (`<DATA_URL>/functions/v1/<name>`, AWS15), which sits
//     behind AWS WAF and forwards to the function URL. The event is a function
//     URL event (payload format 2.0). This layer refuses any request that
//     does not carry the distribution's origin secret (so nobody skips WAF by
//     calling the function URL directly), and then the handler checks the
//     caller exactly as on Supabase (user token, signature…).
//   * `invoke`: only pg_cron calls it, from Aurora with the aws_lambda
//     extension (supabase/migrations/20261216000000_lambda_cron_invocations).
//     It has no URL; IAM is the credential (only the database's role may
//     invoke it). The event is `{ "body": { … } }` and the handler gets a POST
//     with that body and the shared secret header its Supabase caller sends,
//     taken from this function's own secret, so handler.ts stays unchanged.
//
// Configuration: the plain environment of the function plus its secrets in
// Secrets Manager (secrets.ts), read on each invocation through a cache.

import type { APIGatewayProxyStructuredResultV2, LambdaFunctionURLEvent } from 'aws-lambda';
import {
  createLogger,
  parseLogLevel,
  type Logger,
} from '../../../packages/shared/src/observability/logger.ts';
import { observe } from '../../../supabase/functions/_shared/observability.ts';
import {
  isFromEdge,
  ORIGIN_SECRET_HEADER,
  ORIGIN_SECRET_NAME,
  VIEWER_IP_HEADER,
  viewerIpFrom,
} from './origin.ts';
import {
  AWS_DATA_PLACEHOLDER_KEY,
  isAwsDataBackend,
  parseDataUrl,
} from '../service-token/data-backend.ts';
import { isServiceToken } from '../service-token/token.ts';
import type { VerifyCaller } from '../../../supabase/functions/_shared/caller.ts';
import type { InvitedAccounts } from '../../../supabase/functions/redeem-invitation/cognito-redeem.ts';
import type { ObjectStore } from '../../../supabase/functions/_shared/object-store.ts';

export {
  isFromEdge,
  ORIGIN_SECRET_HEADER,
  ORIGIN_SECRET_NAME,
  VIEWER_IP_HEADER,
  viewerIpFrom,
} from './origin.ts';

/** A function URL result (payload format 2.0), always the structured form. */
export type UrlResult = APIGatewayProxyStructuredResultV2;

export type Env = (name: string) => string | undefined;
export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** What every handler.ts receives (a subset of each one's Dependencies). */
export interface HandlerDeps {
  env: Env;
  fetch: FetchLike;
  log: Logger;
  /** The files bucket (AWS14), for the functions that touch files directly. */
  files?: ObjectStore;
  /** The Cognito session check (AWS21), only with DATA_BACKEND=aws. */
  verifyCaller?: VerifyCaller;
  /**
   * The accounts of the user pool (AWS22), only with DATA_BACKEND=aws and
   * only for redeem-invitation. Null when Cognito is not configured.
   */
  invitedAccounts?: InvitedAccounts | null;
}

export type EdgeHandler = (request: Request, deps: HandlerDeps) => Promise<Response>;

export type FunctionKind = 'url' | 'invoke';

/** The header the cron functions check (NOTIFICATIONS_DISPATCH_SECRET). */
export const DISPATCH_SECRET_HEADER = 'x-dispatch-secret';
export const DISPATCH_SECRET_NAME = 'NOTIFICATIONS_DISPATCH_SECRET';

/**
 * Variables that only the Lambda runtime or CDK set: a secret can never
 * replace them (the region, the role's temporary credentials, the handler…,
 * AWS13's DATA_URL, DATA_URL_PARAMETER and SERVICE_TOKEN_KEY_ARN: whoever could write a
 * secret must not be able to send the service token to another host; and
 * AWS14's FILES_BUCKET, the bucket the S3 store signs for; and AWS21's
 * COGNITO_*, the user pool and app clients whose sessions are accepted).
 */
const RUNTIME_ONLY =
  /^(AWS_(REGION|DEFAULT_REGION|ACCESS_KEY_ID|SECRET_ACCESS_KEY|SESSION_TOKEN|LAMBDA_.*|EXECUTION_ENV|XRAY_.*)|LAMBDA_.*|_HANDLER|_X_AMZN_TRACE_ID|NODE_OPTIONS|TZ|DATA_URL|DATA_URL_PARAMETER|SERVICE_TOKEN_KEY_ARN|FILES_BUCKET|COGNITO_USER_POOL_ID|COGNITO_CLIENT_IDS)$/u;

export function isRuntimeOnly(name: string): boolean {
  return RUNTIME_ONLY.test(name);
}

/**
 * The env of one invocation: secrets first, then the plain environment. An
 * empty value counts as missing (the secrets start with empty placeholders),
 * so every handler answers `not_configured` until Mateo fills them in.
 */
export function mergeEnv(
  secrets: Readonly<Record<string, string>>,
  plain: Readonly<Record<string, string | undefined>>,
): Env {
  return (name) => {
    const fromSecret = isRuntimeOnly(name) ? undefined : secrets[name];
    const value = fromSecret !== undefined && fromSecret !== '' ? fromSecret : plain[name];
    return value === '' ? undefined : value;
  };
}

/** The data API names the handlers read (the Supabase names, on both backends). */
const DATA_API_NAMES = new Set(['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY']);

/**
 * The env of one invocation with DATA_BACKEND=aws (AWS13): the handlers keep
 * reading SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY, but
 * they mean PostgREST on AWS (DATA_URL), no anon key (a placeholder PostgREST
 * ignores) and a service token minted for this invocation. Whatever the
 * secret holds under those names (a Supabase URL or key) is never used.
 * Without DATA_URL or a token, the three are missing and every handler
 * answers `not_configured`: it never falls back to Supabase. Any other
 * DATA_BACKEND leaves the env as it is.
 */
export async function withDataBackend(
  env: Env,
  serviceToken: (() => Promise<string>) | undefined,
  warn: (message: string, fields: Record<string, unknown>) => void,
  dataUrlSource?: () => Promise<string | undefined>,
): Promise<Env> {
  if (!isAwsDataBackend(env('DATA_BACKEND'))) return env;
  // The URL of the SSM parameter (data-url.ts) or, without one, DATA_URL.
  const dataUrl = parseDataUrl(dataUrlSource ? await dataUrlSource() : env('DATA_URL'));
  let token: string | undefined;
  if (!dataUrl) {
    warn('DATA_URL is missing or invalid', {});
  } else if (!serviceToken) {
    warn('no service credential (SERVICE_TOKEN_KEY_ARN)', {});
  } else {
    try {
      token = await serviceToken();
    } catch (error) {
      // The error name only: never a message that could carry a token.
      warn('service token failed', { error: error instanceof Error ? error.name : 'Error' });
    }
  }
  const values: Record<string, string | undefined> = token
    ? {
        SUPABASE_URL: dataUrl ?? undefined,
        SUPABASE_ANON_KEY: AWS_DATA_PLACEHOLDER_KEY,
        SUPABASE_SERVICE_ROLE_KEY: token,
      }
    : {};
  return (name) => (DATA_API_NAMES.has(name) ? values[name] : env(name));
}

/**
 * The session check of one invocation (AWS21). With DATA_BACKEND=aws the
 * handlers always get one, so they never ask Supabase Auth, which is not
 * there; without its settings it throws and the caller gets an error, never a
 * session. On Supabase it is undefined and the handlers ask Auth as always.
 */
export function callerCheckFor(
  env: Env,
  verifyCaller: VerifyCaller | undefined,
): VerifyCaller | undefined {
  if (!isAwsDataBackend(env('DATA_BACKEND'))) return undefined;
  return (
    verifyCaller ??
    (() => Promise.reject(new Error('COGNITO_USER_POOL_ID or COGNITO_CLIENT_IDS is missing')))
  );
}

/** The bearer token of a request, if any. */
function bearerOf(headers: Headers): string | null {
  const match = /^Bearer\s+(\S+)$/iu.exec(headers.get('authorization')?.trim() ?? '');
  return match?.[1] ?? null;
}

/** The event aws_lambda sends: `{ "body": { … } }` and nothing else. */
export interface CronEvent {
  body: Record<string, unknown>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isCronEvent(event: unknown): event is CronEvent {
  return (
    isPlainObject(event) &&
    Object.keys(event).length === 1 &&
    isPlainObject(event.body) &&
    !('requestContext' in event)
  );
}

export function isUrlEvent(event: unknown): event is LambdaFunctionURLEvent {
  return (
    isPlainObject(event) &&
    isPlainObject(event.requestContext) &&
    isPlainObject(event.requestContext.http) &&
    typeof event.rawPath === 'string'
  );
}

/**
 * Client address headers a caller could forge. They are dropped and replaced
 * with the viewer address CloudFront saw (`viewerIp`, AWS15) or, without it,
 * the source IP Lambda saw (requestContext.http.sourceIp, which behind
 * CloudFront is an edge server): redeem-invitation keys its per-address limit
 * on `cf-connecting-ip`, and a forged value would give a caller a fresh
 * bucket on every request. The origin secret and the viewer address headers
 * never reach the handler.
 */
const CLIENT_ADDRESS_HEADERS = [
  'cf-connecting-ip',
  'x-forwarded-for',
  'x-real-ip',
  'forwarded',
  ORIGIN_SECRET_HEADER,
  VIEWER_IP_HEADER,
];

/** A function URL event (payload format 2.0) as a web Request. */
export function requestFromUrlEvent(
  event: LambdaFunctionURLEvent,
  viewerIp: string | null = null,
): Request {
  const method = event.requestContext.http.method.toUpperCase();
  const host = event.requestContext.domainName || 'lambda.invalid';
  const query = event.rawQueryString ? `?${event.rawQueryString}` : '';
  const headers = new Headers();
  for (const [name, value] of Object.entries(event.headers ?? {})) {
    if (value !== undefined) headers.set(name, value);
  }
  if (event.cookies?.length) headers.set('cookie', event.cookies.join('; '));
  for (const name of CLIENT_ADDRESS_HEADERS) headers.delete(name);
  const sourceIp = viewerIp ?? event.requestContext.http.sourceIp;
  if (sourceIp) {
    headers.set('cf-connecting-ip', sourceIp);
    headers.set('x-forwarded-for', sourceIp);
  }
  const hasBody = method !== 'GET' && method !== 'HEAD' && event.body !== undefined;
  const body = hasBody
    ? event.isBase64Encoded
      ? Buffer.from(event.body ?? '', 'base64')
      : (event.body ?? '')
    : undefined;
  return new Request(`https://${host}${event.rawPath}${query}`, { method, headers, body });
}

/** The cron event as the POST its Edge Function got from pg_net. */
export function requestFromCronEvent(name: string, event: CronEvent, env: Env): Request {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  const secret = env(DISPATCH_SECRET_NAME);
  if (secret) headers.set(DISPATCH_SECRET_HEADER, secret);
  return new Request(`https://lambda.invalid/${name}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(event.body),
  });
}

const TEXT_TYPES =
  /^(text\/|application\/(json|xml|javascript|x-www-form-urlencoded)|[^;]*\+json|[^;]*\+xml)/iu;

/** A web Response as a function URL result. Binary bodies go in base64. */
export async function urlResultFromResponse(response: Response): Promise<UrlResult> {
  const headers: Record<string, string> = {};
  response.headers.forEach((value, name) => {
    if (name !== 'set-cookie') headers[name] = value;
  });
  const cookies = response.headers.getSetCookie();
  const bytes = Buffer.from(await response.arrayBuffer());
  const contentType = response.headers.get('content-type') ?? '';
  const textual = bytes.length === 0 || TEXT_TYPES.test(contentType);
  return {
    statusCode: response.status,
    headers,
    ...(cookies.length ? { cookies } : {}),
    body: textual ? bytes.toString('utf8') : bytes.toString('base64'),
    isBase64Encoded: !textual,
  };
}

/** What a cron invocation returns (aws_lambda discards it in Event mode). */
export interface CronResult {
  statusCode: number;
  body: unknown;
}

async function cronResultFromResponse(response: Response): Promise<CronResult> {
  const text = await response.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  return { statusCode: response.status, body };
}

export interface RuntimeOptions {
  /** The Edge Function's name: the service of its log lines. */
  name: string;
  kind: FunctionKind;
  /** Extra headers of the JSON 500 (the CORS of a browser-facing function). */
  errorHeaders?: Record<string, string> | undefined;
  /** This function's secrets (secrets.ts); `{}` when it has none. */
  loadSecrets: () => Promise<Record<string, string>>;
  /** The plain environment (process.env in Lambda). */
  plainEnv: Readonly<Record<string, string | undefined>>;
  /** Mints the service token for DATA_BACKEND=aws (AWS13); undefined without a key. */
  serviceToken?: (() => Promise<string>) | undefined;
  /** The URL of PostgREST on AWS, read at run time (AWS13, data-url.ts). */
  dataUrl?: (() => Promise<string | undefined>) | undefined;
  /** The files bucket (AWS14, files.ts); the handler uses it with STORAGE_BACKEND=aws. */
  files?: ObjectStore | undefined;
  /** Checks a Cognito session (AWS21, cognito-caller.ts); used with DATA_BACKEND=aws. */
  verifyCaller?: VerifyCaller | undefined;
  /**
   * The accounts of the user pool (AWS22, cognito-accounts.ts); used with
   * DATA_BACKEND=aws. Null: this function needs them and they are missing.
   */
  invitedAccounts?: InvitedAccounts | null | undefined;
  fetch?: FetchLike | undefined;
  sink?: ((level: string, line: string) => void) | undefined;
}

const BAD_EVENT: UrlResult = {
  statusCode: 400,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ error: 'bad_request' }),
};

/** A request that did not come through CloudFront (AWS15). */
const NOT_FROM_EDGE: UrlResult = {
  statusCode: 403,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ error: 'forbidden' }),
};

/** A header of a function URL event, whatever its case. */
function headerOf(event: LambdaFunctionURLEvent, name: string): string | undefined {
  for (const [key, value] of Object.entries(event.headers ?? {})) {
    if (key.toLowerCase() === name) return value;
  }
  return undefined;
}

/**
 * The Lambda entry point of one Edge Function. Events of the other kind are
 * refused before the handler runs: a cron function never answers a URL event
 * (it has no URL, but a misconfiguration must not open it), and a URL
 * function never gets the shared secret header from this layer.
 */
export function createLambdaHandler(
  handler: EdgeHandler,
  options: RuntimeOptions,
): (event: unknown) => Promise<UrlResult | CronResult> {
  const fetchImpl: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const plain = options.plainEnv;
  const refusalLog = createLogger({
    service: options.name,
    level: parseLogLevel(plain.LOG_LEVEL),
    sink: options.sink,
  });

  return async (event) => {
    const wantsCron = options.kind === 'invoke';
    if (wantsCron ? !isCronEvent(event) : !isUrlEvent(event)) {
      refusalLog.warn('event refused', { kind: options.kind });
      if (wantsCron) throw new Error(`${options.name}: unexpected event`);
      return BAD_EVENT;
    }

    const env = await withDataBackend(
      mergeEnv(await options.loadSecrets(), plain),
      options.serviceToken,
      (msg, fields) => refusalLog.warn(msg, fields),
      options.dataUrl,
    );
    const verifyCaller = callerCheckFor(env, options.verifyCaller);
    const invitedAccounts = isAwsDataBackend(env('DATA_BACKEND'))
      ? options.invitedAccounts
      : undefined;
    const observed = observe(
      options.name,
      (request, log) =>
        handler(request, {
          env,
          fetch: fetchImpl,
          log,
          ...(options.files ? { files: options.files } : {}),
          ...(verifyCaller ? { verifyCaller } : {}),
          ...(invitedAccounts !== undefined ? { invitedAccounts } : {}),
        }),
      // The merged env, so LOG_LEVEL in the function's secret applies.
      { env, reporter: null, errorHeaders: options.errorHeaders, sink: options.sink },
    );

    if (wantsCron) {
      const response = await observed(requestFromCronEvent(options.name, event as CronEvent, env));
      return cronResultFromResponse(response);
    }
    const urlEvent = event as LambdaFunctionURLEvent;
    // AWS15: only requests that went through CloudFront and WAF. The secret
    // comes from Secrets Manager (merged env), never from the request.
    if (!isFromEdge(headerOf(urlEvent, ORIGIN_SECRET_HEADER), env(ORIGIN_SECRET_NAME))) {
      refusalLog.warn('request without the edge origin secret refused');
      return NOT_FROM_EDGE;
    }
    const viewerIp = viewerIpFrom(headerOf(urlEvent, VIEWER_IP_HEADER));
    const request = requestFromUrlEvent(urlEvent, viewerIp);
    // AWS13: a service token (ours or Supabase's service key) is never a
    // caller's credential: refused before the handler, whatever the backend.
    const bearer = bearerOf(request.headers);
    if (bearer && isServiceToken(bearer)) {
      refusalLog.warn('service token refused', {});
      return {
        statusCode: 401,
        headers: { 'content-type': 'application/json', ...options.errorHeaders },
        body: JSON.stringify({ error: 'unauthorized' }),
      };
    }
    const response = await observed(request);
    return urlResultFromResponse(response);
  };
}
