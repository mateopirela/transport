import type { LambdaFunctionURLEvent } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { handleDispatch } from '../../../supabase/functions/dispatch-notifications/handler.ts';
import {
  CORS_HEADERS,
  handleRecommendations,
} from '../../../supabase/functions/recommendations/handler.ts';
import {
  createLambdaHandler,
  DISPATCH_SECRET_HEADER,
  isCronEvent,
  isFromEdge,
  mergeEnv,
  ORIGIN_SECRET_HEADER,
  ORIGIN_SECRET_NAME,
  VIEWER_IP_HEADER,
  viewerIpFrom,
  requestFromUrlEvent,
  urlResultFromResponse,
  type CronResult,
  type EdgeHandler,
  type FetchLike,
  type UrlResult,
} from './runtime.ts';

/** The origin secret of the tests: CloudFront adds it to every request. */
const EDGE = 'edge-origin-secret-of-the-tests';

function urlEvent(overrides: Partial<LambdaFunctionURLEvent> = {}): LambdaFunctionURLEvent {
  return {
    version: '2.0',
    routeKey: '$default',
    rawPath: '/',
    rawQueryString: '',
    headers: { 'content-type': 'application/json', [ORIGIN_SECRET_HEADER]: EDGE },
    isBase64Encoded: false,
    body: '{}',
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
    ...overrides,
  };
}

const quiet = () => undefined;

function harness(
  handler: EdgeHandler,
  kind: 'url' | 'invoke',
  secrets: Record<string, string> = {},
  fetchImpl: FetchLike = () => Promise.reject(new Error('no network in tests')),
) {
  return createLambdaHandler(handler, {
    name: 'test-function',
    kind,
    errorHeaders: CORS_HEADERS,
    loadSecrets: () => Promise.resolve({ [ORIGIN_SECRET_NAME]: EDGE, ...secrets }),
    plainEnv: { AWS_REGION: 'us-east-1', LOG_LEVEL: 'error' },
    fetch: fetchImpl,
    sink: quiet,
  });
}

describe('mergeEnv', () => {
  it('prefers the secret, treats empty values as missing and never overrides the runtime', () => {
    const env = mergeEnv(
      {
        SUPABASE_URL: 'https://db.test',
        EMPTY: '',
        AWS_REGION: 'eu-west-1',
        AWS_SESSION_TOKEN: 'x',
      },
      { SUPABASE_URL: 'https://plain.test', EMPTY: '', AWS_REGION: 'us-east-1', LOG_LEVEL: 'info' },
    );
    expect(env('SUPABASE_URL')).toBe('https://db.test');
    expect(env('EMPTY')).toBeUndefined();
    expect(env('AWS_REGION')).toBe('us-east-1');
    expect(env('AWS_SESSION_TOKEN')).toBeUndefined();
    expect(env('LOG_LEVEL')).toBe('info');
    expect(env('MISSING')).toBeUndefined();
  });

  it('never lets a secret choose the files bucket (AWS14)', () => {
    const env = mergeEnv({ FILES_BUCKET: 'someone-elses-bucket' }, { FILES_BUCKET: 'files' });
    expect(env('FILES_BUCKET')).toBe('files');
  });

  it('lets a secret set the AWS_* names the handlers read (Location, SMS)', () => {
    const env = mergeEnv({ AWS_LOCATION_API_KEY: 'v1.public.key' }, {});
    expect(env('AWS_LOCATION_API_KEY')).toBe('v1.public.key');
  });
});

describe('requestFromUrlEvent', () => {
  it('keeps method, path, query, headers, cookies and a base64 body', async () => {
    const request = requestFromUrlEvent(
      urlEvent({
        rawPath: '/x',
        rawQueryString: 'a=1&b=2',
        headers: { authorization: 'Bearer t', 'content-type': 'text/plain' },
        cookies: ['a=1', 'b=2'],
        body: Buffer.from('hola').toString('base64'),
        isBase64Encoded: true,
      }),
    );
    expect(request.method).toBe('POST');
    expect(request.url).toBe('https://abc.lambda-url.us-east-1.on.aws/x?a=1&b=2');
    expect(request.headers.get('authorization')).toBe('Bearer t');
    expect(request.headers.get('cookie')).toBe('a=1; b=2');
    expect(await request.text()).toBe('hola');
  });

  it('replaces forged client address headers with the source IP Lambda saw', () => {
    const request = requestFromUrlEvent(
      urlEvent({
        headers: {
          'cf-connecting-ip': '198.51.100.7',
          'x-forwarded-for': '198.51.100.8, 198.51.100.9',
          'x-real-ip': '198.51.100.10',
          forwarded: 'for=198.51.100.11',
        },
      }),
    );
    expect(request.headers.get('cf-connecting-ip')).toBe('203.0.113.1');
    expect(request.headers.get('x-forwarded-for')).toBe('203.0.113.1');
    expect(request.headers.get('x-real-ip')).toBeNull();
    expect(request.headers.get('forwarded')).toBeNull();
  });

  it('uses the viewer address CloudFront saw and drops the edge headers', () => {
    const request = requestFromUrlEvent(
      urlEvent({
        headers: {
          [ORIGIN_SECRET_HEADER]: EDGE,
          [VIEWER_IP_HEADER]: '198.51.100.20',
          'cf-connecting-ip': '198.51.100.7',
        },
      }),
      '198.51.100.20',
    );
    expect(request.headers.get('cf-connecting-ip')).toBe('198.51.100.20');
    expect(request.headers.get('x-forwarded-for')).toBe('198.51.100.20');
    expect(request.headers.get(ORIGIN_SECRET_HEADER)).toBeNull();
    expect(request.headers.get(VIEWER_IP_HEADER)).toBeNull();
  });

  it('drops the body of a GET', () => {
    const event = urlEvent({ body: 'ignored' });
    event.requestContext.http.method = 'GET';
    expect(requestFromUrlEvent(event).body).toBeNull();
  });
});

describe('urlResultFromResponse', () => {
  it('returns JSON as text and binary bodies in base64, cookies apart', async () => {
    const json = await urlResultFromResponse(
      new Response('{"ok":true}', {
        status: 201,
        headers: { 'Content-Type': 'application/json', 'Set-Cookie': 'a=1' },
      }),
    );
    expect(json).toMatchObject({ statusCode: 201, body: '{"ok":true}', isBase64Encoded: false });
    expect(json.cookies).toEqual(['a=1']);
    expect(json.headers?.['set-cookie']).toBeUndefined();

    const binary = await urlResultFromResponse(
      new Response(new Uint8Array([0, 255]), { headers: { 'Content-Type': 'application/pdf' } }),
    );
    expect(binary).toMatchObject({ body: 'AP8=', isBase64Encoded: true });
  });
});

describe('isFromEdge and viewerIpFrom', () => {
  it('needs the exact secret, and a secret at all', () => {
    expect(isFromEdge(EDGE, EDGE)).toBe(true);
    expect(isFromEdge(`${EDGE}x`, EDGE)).toBe(false);
    expect(isFromEdge('', EDGE)).toBe(false);
    expect(isFromEdge(undefined, EDGE)).toBe(false);
    expect(isFromEdge(EDGE, undefined)).toBe(false);
    expect(isFromEdge(undefined, undefined)).toBe(false);
  });

  it('accepts IPv4 and IPv6 addresses only', () => {
    expect(viewerIpFrom('198.51.100.20')).toBe('198.51.100.20');
    expect(viewerIpFrom(' 2001:DB8::1 ')).toBe('2001:db8::1');
    expect(viewerIpFrom('999.1.1.1')).toBeNull();
    expect(viewerIpFrom('198.51.100.20, 10.0.0.1')).toBeNull();
    expect(viewerIpFrom('localhost')).toBeNull();
    expect(viewerIpFrom(undefined)).toBeNull();
  });
});

describe('isCronEvent', () => {
  it('accepts only { body: {…} }', () => {
    expect(isCronEvent({ body: {} })).toBe(true);
    expect(isCronEvent({ body: { list: '69b' } })).toBe(true);
    expect(isCronEvent({ body: [] })).toBe(false);
    expect(isCronEvent({ body: {}, extra: 1 })).toBe(false);
    expect(isCronEvent(urlEvent())).toBe(false);
    expect(isCronEvent(null)).toBe(false);
  });
});

describe('createLambdaHandler', () => {
  it('refuses a cron event on a URL function and a URL event on a cron function', async () => {
    const handler = vi.fn<EdgeHandler>(() => Promise.resolve(new Response('{}')));
    const url = harness(handler, 'url');
    expect(await url({ body: {} })).toMatchObject({ statusCode: 400 });
    const cron = harness(handler, 'invoke', { NOTIFICATIONS_DISPATCH_SECRET: 's' });
    await expect(cron(urlEvent())).rejects.toThrow('unexpected event');
    expect(handler).not.toHaveBeenCalled();
  });

  it('refuses a URL request without the origin secret, or with a wrong one', async () => {
    const handler = vi.fn<EdgeHandler>(() => Promise.resolve(new Response('{}')));
    const run = harness(handler, 'url');
    const direct = (await run(
      urlEvent({ headers: { 'content-type': 'application/json' } }),
    )) as UrlResult;
    expect(direct.statusCode).toBe(403);
    const wrong = (await run(
      urlEvent({ headers: { [ORIGIN_SECRET_HEADER]: 'guess' } }),
    )) as UrlResult;
    expect(wrong.statusCode).toBe(403);
    expect(handler).not.toHaveBeenCalled();
  });

  it('passes the files store to the handler only when it has one (AWS14)', async () => {
    const files = {
      presignGet: vi.fn(),
      presignPut: vi.fn(),
      head: vi.fn(),
      read: vi.fn(),
      confirm: vi.fn(),
    };
    const seen: unknown[] = [];
    const handler: EdgeHandler = (_request, deps) => {
      seen.push(deps.files);
      return Promise.resolve(new Response('{}'));
    };
    const options = {
      name: 'test-function',
      kind: 'url' as const,
      loadSecrets: () => Promise.resolve({ [ORIGIN_SECRET_NAME]: EDGE }),
      plainEnv: { LOG_LEVEL: 'error' },
      sink: quiet,
    };
    await createLambdaHandler(handler, { ...options, files })(urlEvent());
    await createLambdaHandler(handler, options)(urlEvent());
    expect(seen).toEqual([files, undefined]);
  });

  it('gives the accounts of Cognito only with the data on AWS (AWS22)', async () => {
    const accounts = {
      find: vi.fn(),
      findMoved: vi.fn(),
      create: vi.fn(),
      setPassword: vi.fn(),
      signOutEverywhere: vi.fn(),
      remove: vi.fn(),
    };
    const seen: unknown[] = [];
    const handler: EdgeHandler = (_request, deps) => {
      seen.push(deps.invitedAccounts);
      return Promise.resolve(new Response('{}'));
    };
    const run = (backend: string, invitedAccounts?: typeof accounts | null) =>
      createLambdaHandler(handler, {
        name: 'test-function',
        kind: 'url',
        loadSecrets: () => Promise.resolve({ [ORIGIN_SECRET_NAME]: EDGE, DATA_BACKEND: backend }),
        plainEnv: { LOG_LEVEL: 'error' },
        sink: quiet,
        invitedAccounts,
      })(urlEvent());
    await run('aws', accounts);
    // Not configured: the handler must know, and never fall back to Supabase.
    await run('aws', null);
    await run('aws');
    await run('supabase', accounts);
    expect(seen).toEqual([accounts, null, undefined, undefined]);
  });

  it('refuses every URL request while the origin secret is not set', async () => {
    const handler = vi.fn<EdgeHandler>(() => Promise.resolve(new Response('{}')));
    const run = createLambdaHandler(handler, {
      name: 'test-function',
      kind: 'url',
      loadSecrets: () => Promise.resolve({ [ORIGIN_SECRET_NAME]: '' }),
      plainEnv: { LOG_LEVEL: 'error' },
      sink: quiet,
    });
    expect(await run(urlEvent())).toMatchObject({ statusCode: 403 });
    expect(await run(urlEvent({ headers: { [ORIGIN_SECRET_HEADER]: '' } }))).toMatchObject({
      statusCode: 403,
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it('gives the handler the viewer address from CloudFront, not a forged one', async () => {
    let seen: string | null = null;
    const run = harness((request) => {
      seen = request.headers.get('cf-connecting-ip');
      return Promise.resolve(new Response('{}'));
    }, 'url');
    await run(
      urlEvent({
        headers: {
          [ORIGIN_SECRET_HEADER]: EDGE,
          [VIEWER_IP_HEADER]: '198.51.100.30',
          'cf-connecting-ip': '198.51.100.7',
        },
      }),
    );
    expect(seen).toBe('198.51.100.30');
  });

  it('answers an unexpected exception with the JSON 500 of observe() and the CORS headers', async () => {
    const run = harness(() => Promise.reject(new Error('boom')), 'url');
    const result = (await run(urlEvent())) as UrlResult;
    expect(result.statusCode).toBe(500);
    expect(result.headers?.['access-control-allow-origin']).toBe('*');
    expect(JSON.parse(result.body ?? '')).toMatchObject({ error: 'internal_error' });
    expect(result.headers?.['x-request-id']).toMatch(/^[\w-]{8,64}$/u);
  });

  it('never sends the dispatch secret header to a URL function', async () => {
    let seen: string | null = 'unset';
    const run = harness(
      (request) => {
        seen = request.headers.get(DISPATCH_SECRET_HEADER);
        return Promise.resolve(new Response('{}'));
      },
      'url',
      { NOTIFICATIONS_DISPATCH_SECRET: 's' },
    );
    await run(urlEvent());
    expect(seen).toBeNull();
  });

  it('takes LOG_LEVEL from the function secret for the request log', async () => {
    const lines = (secrets: Record<string, string>) => {
      const seen: string[] = [];
      const run = createLambdaHandler(() => Promise.resolve(new Response('{}')), {
        name: 'test-function',
        kind: 'url',
        loadSecrets: () => Promise.resolve({ [ORIGIN_SECRET_NAME]: EDGE, ...secrets }),
        plainEnv: { LOG_LEVEL: 'error' },
        sink: (_level, line) => seen.push(line),
      });
      return run(urlEvent()).then(() => seen);
    };
    expect(await lines({})).toHaveLength(0);
    expect((await lines({ LOG_LEVEL: 'debug' })).length).toBeGreaterThan(0);
  });
});

// The real handlers through the adapter: the same files Supabase runs.
describe('real handlers on the adapter', () => {
  it('recommendations: CORS preflight, 401 without a token', async () => {
    const run = harness(handleRecommendations, 'url', {
      SUPABASE_URL: 'https://db.test',
      SUPABASE_ANON_KEY: 'anon',
    });
    const preflight = urlEvent({ body: undefined });
    preflight.requestContext.http.method = 'OPTIONS';
    const options = (await run(preflight)) as UrlResult;
    expect(options.statusCode).toBe(204);
    expect(options.headers?.['access-control-allow-origin']).toBe('*');

    const anonymous = (await run(urlEvent())) as UrlResult;
    expect(anonymous.statusCode).toBe(401);
  });

  it('dispatch-notifications: not configured without its secrets', async () => {
    const run = harness(handleDispatch, 'invoke');
    expect(await run({ body: {} })).toEqual({
      statusCode: 503,
      body: { error: 'not_configured' },
    });
  });

  it('dispatch-notifications: a cron event runs a dispatch with the service key', async () => {
    const calls: { url: string; apikey: string | null }[] = [];
    const fetchFake: FetchLike = (input, init) => {
      calls.push({ url: input, apikey: new Headers(init.headers).get('apikey') });
      const body = input.endsWith('/consume_service_rate_limit') ? 0 : [];
      return Promise.resolve(new Response(JSON.stringify(body)));
    };
    const run = harness(
      handleDispatch,
      'invoke',
      {
        NOTIFICATIONS_DISPATCH_SECRET: 'generated-secret',
        SUPABASE_URL: 'https://db.test',
        SUPABASE_SERVICE_ROLE_KEY: 'service-key',
      },
      fetchFake,
    );
    const result = (await run({ body: {} })) as CronResult;
    expect(result.statusCode).toBe(200);
    expect(result.body).toMatchObject({ claimed: 0 });
    expect(calls.map((call) => call.url)).toEqual([
      'https://db.test/rest/v1/rpc/consume_service_rate_limit',
      'https://db.test/rest/v1/rpc/claim_notifications',
    ]);
    expect(calls.every((call) => call.apikey === 'service-key')).toBe(true);
  });
});
