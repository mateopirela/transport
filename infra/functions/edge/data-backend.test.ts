// AWS13: the Edge Functions on Lambda with DATA_BACKEND=aws use PostgREST on
// AWS with a minted service token, never Supabase's static key.
import type { LambdaFunctionURLEvent } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import type { VerifyCaller } from '../../../supabase/functions/_shared/caller.ts';
import { handleDispatch } from '../../../supabase/functions/dispatch-notifications/handler.ts';
import { handleTripRoutePath } from '../../../supabase/functions/trip-route-path/handler.ts';
import { AWS_DATA_PLACEHOLDER_KEY } from '../service-token/data-backend.ts';
import {
  createLambdaHandler,
  isRuntimeOnly,
  ORIGIN_SECRET_HEADER,
  ORIGIN_SECRET_NAME,
  mergeEnv,
  withDataBackend,
  type CronResult,
  type EdgeHandler,
  type FetchLike,
  type UrlResult,
} from './runtime.ts';

const DATA_URL = 'https://d111111abcdef8.cloudfront.net';
const SERVICE_TOKEN = 'eyJhbGciOiJSUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.c2lnbmF0dXJl';
const quiet = () => undefined;
/** The origin secret CloudFront adds (AWS15). */
const EDGE = 'edge-origin-secret-for-tests';

function urlEvent(authorization?: string): LambdaFunctionURLEvent {
  return {
    version: '2.0',
    routeKey: '$default',
    rawPath: '/',
    rawQueryString: '',
    headers: {
      'content-type': 'application/json',
      [ORIGIN_SECRET_HEADER]: EDGE,
      ...(authorization ? { authorization } : {}),
    },
    isBase64Encoded: false,
    body: JSON.stringify({ tripId: '11111111-1111-4111-8111-111111111111' }),
    requestContext: {
      accountId: 'anonymous',
      apiId: 'abc',
      domainName: 'abc.lambda-url.us-east-1.on.aws',
      domainPrefix: 'abc',
      http: {
        method: 'POST',
        path: '/',
        protocol: 'HTTP/1.1',
        sourceIp: '203.0.113.1',
        userAgent: 'test',
      },
      requestId: 'req',
      routeKey: '$default',
      stage: '$default',
      time: '14/Dec/2026:00:00:00 +0000',
      timeEpoch: 0,
    },
  };
}

function harness(
  handler: EdgeHandler,
  kind: 'url' | 'invoke',
  options: {
    secrets?: Record<string, string>;
    plain?: Record<string, string>;
    serviceToken?: () => Promise<string>;
    fetch?: FetchLike;
    verifyCaller?: VerifyCaller;
  },
) {
  return createLambdaHandler(handler, {
    name: 'test-function',
    kind,
    loadSecrets: () => Promise.resolve({ [ORIGIN_SECRET_NAME]: EDGE, ...options.secrets }),
    plainEnv: { AWS_REGION: 'us-east-1', LOG_LEVEL: 'error', ...options.plain },
    serviceToken: options.serviceToken,
    verifyCaller: options.verifyCaller,
    fetch: options.fetch ?? (() => Promise.reject(new Error('no network in tests'))),
    sink: quiet,
  });
}

/** What dispatch-notifications sends, with every header it set. */
function recordingFetch() {
  const calls: { url: string; headers: Headers }[] = [];
  const fetchImpl: FetchLike = (input, init) => {
    calls.push({ url: input, headers: new Headers(init.headers) });
    const body = input.endsWith('/consume_service_rate_limit') ? 0 : [];
    return Promise.resolve(new Response(JSON.stringify(body)));
  };
  return { calls, fetchImpl };
}

const SUPABASE_SECRETS = {
  NOTIFICATIONS_DISPATCH_SECRET: 'generated-secret',
  SUPABASE_URL: 'https://project.supabase.co',
  SUPABASE_ANON_KEY: 'supabase-anon',
  SUPABASE_SERVICE_ROLE_KEY: 'supabase-service-key',
};

describe('withDataBackend', () => {
  it('leaves the env alone unless DATA_BACKEND is aws', async () => {
    const env = mergeEnv(SUPABASE_SECRETS, {});
    const token = vi.fn(() => Promise.resolve(SERVICE_TOKEN));
    const same = await withDataBackend(env, token, quiet);
    expect(same('SUPABASE_SERVICE_ROLE_KEY')).toBe('supabase-service-key');
    expect(token).not.toHaveBeenCalled();
  });

  it('with aws: PostgREST on AWS, a placeholder anon key and the minted token', async () => {
    const env = mergeEnv({ ...SUPABASE_SECRETS, DATA_BACKEND: 'aws' }, { DATA_URL });
    const aws = await withDataBackend(env, () => Promise.resolve(SERVICE_TOKEN), quiet);
    expect(aws('SUPABASE_URL')).toBe(DATA_URL);
    expect(aws('SUPABASE_ANON_KEY')).toBe(AWS_DATA_PLACEHOLDER_KEY);
    expect(aws('SUPABASE_SERVICE_ROLE_KEY')).toBe(SERVICE_TOKEN);
    expect(aws('NOTIFICATIONS_DISPATCH_SECRET')).toBe('generated-secret');
  });

  it('with aws and no DATA_URL, key or token: nothing, never the Supabase values', async () => {
    const env = mergeEnv({ ...SUPABASE_SECRETS, DATA_BACKEND: 'aws' }, { DATA_URL });
    const noUrl = mergeEnv({ ...SUPABASE_SECRETS, DATA_BACKEND: 'aws' }, {});
    const warn = vi.fn();
    for (const result of [
      await withDataBackend(noUrl, () => Promise.resolve(SERVICE_TOKEN), warn),
      await withDataBackend(env, undefined, warn),
      await withDataBackend(env, () => Promise.reject(new Error(`leak ${SERVICE_TOKEN}`)), warn),
    ]) {
      expect(result('SUPABASE_URL')).toBeUndefined();
      expect(result('SUPABASE_ANON_KEY')).toBeUndefined();
      expect(result('SUPABASE_SERVICE_ROLE_KEY')).toBeUndefined();
    }
    // Only the error's name is logged.
    expect(JSON.stringify(warn.mock.calls)).not.toContain(SERVICE_TOKEN);
  });

  it('takes the URL from the SSM source when there is one', async () => {
    const env = mergeEnv({ DATA_BACKEND: 'aws' }, {});
    const aws = await withDataBackend(
      env,
      () => Promise.resolve(SERVICE_TOKEN),
      quiet,
      () => Promise.resolve(DATA_URL),
    );
    expect(aws('SUPABASE_URL')).toBe(DATA_URL);
    const unreadable = await withDataBackend(
      env,
      () => Promise.resolve(SERVICE_TOKEN),
      quiet,
      () => Promise.resolve(undefined),
    );
    expect(unreadable('SUPABASE_SERVICE_ROLE_KEY')).toBeUndefined();
  });

  it('never lets a secret replace DATA_URL or the signing key', () => {
    expect(isRuntimeOnly('DATA_URL_PARAMETER')).toBe(true);
    expect(isRuntimeOnly('DATA_URL')).toBe(true);
    expect(isRuntimeOnly('SERVICE_TOKEN_KEY_ARN')).toBe(true);
    const env = mergeEnv(
      { DATA_URL: 'https://attacker.example', SERVICE_TOKEN_KEY_ARN: 'x' },
      { DATA_URL },
    );
    expect(env('DATA_URL')).toBe(DATA_URL);
    expect(env('SERVICE_TOKEN_KEY_ARN')).toBeUndefined();
  });
});

describe('Edge Functions with DATA_BACKEND=aws', () => {
  it('dispatch-notifications calls PostgREST on AWS with the service token only', async () => {
    const { calls, fetchImpl } = recordingFetch();
    const run = harness(handleDispatch, 'invoke', {
      secrets: { ...SUPABASE_SECRETS, DATA_BACKEND: 'aws' },
      plain: { DATA_URL },
      serviceToken: () => Promise.resolve(SERVICE_TOKEN),
      fetch: fetchImpl,
    });
    const result = (await run({ body: {} })) as CronResult;
    expect(result.statusCode).toBe(200);
    expect(calls.map((call) => call.url)).toEqual([
      `${DATA_URL}/rest/v1/rpc/consume_service_rate_limit`,
      `${DATA_URL}/rest/v1/rpc/claim_notifications`,
    ]);
    for (const call of calls) {
      expect(call.headers.get('authorization')).toBe(`Bearer ${SERVICE_TOKEN}`);
      expect(JSON.stringify([...call.headers])).not.toContain('supabase-service-key');
    }
  });

  it('dispatch-notifications answers not_configured without the credential', async () => {
    const { calls, fetchImpl } = recordingFetch();
    const run = harness(handleDispatch, 'invoke', {
      secrets: { ...SUPABASE_SECRETS, DATA_BACKEND: 'aws' },
      plain: { DATA_URL },
      fetch: fetchImpl,
    });
    expect(await run({ body: {} })).toEqual({ statusCode: 503, body: { error: 'not_configured' } });
    expect(calls).toEqual([]);
  });

  it('a browser-facing function refuses a service token as the caller, on any backend', async () => {
    const handler = vi.fn<EdgeHandler>(() => Promise.resolve(new Response('{}')));
    const payload = Buffer.from(JSON.stringify({ iss: 'transport-service' })).toString('base64url');
    const supabaseKey = Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url');
    for (const plain of [{}, { DATA_URL }] as Record<string, string>[]) {
      const run = harness(handler, 'url', { plain, secrets: { DATA_BACKEND: 'aws' } });
      for (const token of [`e30.${payload}.sig`, `e30.${supabaseKey}.sig`]) {
        const result = (await run(urlEvent(`Bearer ${token}`))) as UrlResult;
        expect(result.statusCode).toBe(401);
      }
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it('trip-route-path never gets the service token from the caller side', async () => {
    const seen: Headers[] = [];
    const checked: string[] = [];
    const run = harness(handleTripRoutePath, 'url', {
      secrets: { DATA_BACKEND: 'aws' },
      plain: { DATA_URL },
      serviceToken: () => Promise.resolve(SERVICE_TOKEN),
      verifyCaller: (token) => {
        checked.push(token);
        return Promise.resolve('22222222-2222-4222-8222-222222222222');
      },
      fetch: (_input, init) => {
        seen.push(new Headers(init.headers));
        return Promise.resolve(new Response('{}', { status: 401 }));
      },
    });
    const userToken = `e30.${Buffer.from(JSON.stringify({ token_use: 'access', role: 'authenticated' })).toString('base64url')}.sig`;
    const result = (await run(urlEvent(`Bearer ${userToken}`))) as UrlResult;
    expect(result.statusCode).toBe(401);
    expect(result.body).not.toContain(SERVICE_TOKEN);
    // The user is checked (AWS21), and the first call goes with their own token.
    expect(checked).toEqual([userToken]);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.get('authorization')).toBe(`Bearer ${userToken}`);
  });

  it('without the Cognito settings no caller is accepted (AWS21)', async () => {
    const { calls, fetchImpl } = recordingFetch();
    const run = harness(handleTripRoutePath, 'url', {
      secrets: { DATA_BACKEND: 'aws' },
      plain: { DATA_URL },
      serviceToken: () => Promise.resolve(SERVICE_TOKEN),
      fetch: fetchImpl,
    });
    const result = (await run(urlEvent('Bearer e30.e30.sig'))) as UrlResult;
    expect(result.statusCode).toBe(502);
    expect(calls).toEqual([]);
  });
});
