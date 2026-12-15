// AWS21: the functions on Lambda accept a Cognito session and nothing else.
// The keys are generated here for each run; no network and no AWS.
import { createHmac, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inspect } from 'node:util';
import type { LambdaFunctionURLEvent } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { handleIssueClientCfdi } from '../../../supabase/functions/issue-client-cfdi/handler.ts';
import { handleSharedDocumentUrl } from '../../../supabase/functions/shared-document-url/handler.ts';
import { handleTripRoutePath } from '../../../supabase/functions/trip-route-path/handler.ts';
import { handleValidateCarrierCfdi } from '../../../supabase/functions/validate-carrier-cfdi/handler.ts';
import { EDGE_FUNCTIONS } from './catalog.ts';
import {
  callerVerifierFromEnv,
  createCognitoCallerVerifier,
  type CognitoCallerDeps,
} from './cognito-caller.ts';
import {
  callerCheckFor,
  createLambdaHandler,
  isRuntimeOnly,
  ORIGIN_SECRET_HEADER,
  ORIGIN_SECRET_NAME,
  type EdgeHandler,
  type UrlResult,
} from './runtime.ts';

const POOL = 'us-east-1_TestPool1';
const ISSUER = `https://cognito-idp.us-east-1.amazonaws.com/${POOL}`;
const WEB = 'webclient0000000000000000a';
const MOBILE = 'mobileclient00000000000000';
const USER = 'a3400000-0000-4000-8000-000000000001';
const SUB = 'b3400000-0000-4000-8000-000000000002';

const pool = generateKeyPairSync('rsa', { modulusLength: 2048 });
const foreign = generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = 'pool-key-1';
const JWKS = {
  keys: [{ ...pool.publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' }],
};

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const now = () => Math.floor(Date.now() / 1000);

function jwt(
  claims: Record<string, unknown>,
  options: { key?: KeyObject; header?: Record<string, unknown> } = {},
): string {
  const input = `${b64({ alg: 'RS256', kid: KID, ...options.header })}.${b64(claims)}`;
  const signature = sign('sha256', Buffer.from(input), options.key ?? pool.privateKey);
  return `${input}.${signature.toString('base64url')}`;
}

/** The claims of an access token of the pool, as AWS7's trigger leaves them. */
const access = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  sub: SUB,
  iss: ISSUER,
  client_id: WEB,
  token_use: 'access',
  scope: 'aws.cognito.signin.user.admin',
  role: 'authenticated',
  app_user_id: USER,
  aal: 'aal1',
  iat: now() - 60,
  exp: now() + 3000,
  ...over,
});

function setup(
  getUser: () => { status: number; body: unknown } = () => ({ status: 200, body: {} }),
  fetchJwks: CognitoCallerDeps['fetchJwks'] = () =>
    Promise.resolve(new TextEncoder().encode(JSON.stringify(JWKS)).buffer),
) {
  const calls: { url: string; target: string | undefined; body: string }[] = [];
  const jwksUris: string[] = [];
  const verify = createCognitoCallerVerifier(
    { userPoolId: POOL, clientIds: [WEB, MOBILE] },
    {
      fetch: (url, init) => {
        calls.push({ url, target: init.headers['X-Amz-Target'], body: init.body });
        const { status, body } = getUser();
        return Promise.resolve(new Response(JSON.stringify(body), { status }));
      },
      fetchJwks: (uri) => {
        jwksUris.push(uri);
        return fetchJwks(uri);
      },
    },
  );
  return { verify, calls, jwksUris };
}

describe('createCognitoCallerVerifier', () => {
  it('answers the app_user_id of a live session, never the Cognito sub', async () => {
    const { verify, calls, jwksUris } = setup();
    const token = jwt(access());
    expect(await verify(token)).toBe(USER);
    expect(jwksUris).toEqual([`${ISSUER}/.well-known/jwks.json`]);
    expect(calls).toEqual([
      {
        url: 'https://cognito-idp.us-east-1.amazonaws.com/',
        target: 'AWSCognitoIdentityProviderService.GetUser',
        body: JSON.stringify({ AccessToken: token }),
      },
    ]);
  });

  it('accepts the mobile client and keeps the keys between calls', async () => {
    const { verify, jwksUris } = setup();
    expect(await verify(jwt(access({ client_id: MOBILE })))).toBe(USER);
    expect(await verify(jwt(access({ app_user_id: USER.toUpperCase() })))).toBe(USER);
    expect(jwksUris).toHaveLength(1);
  });

  const unsigned = `${b64({ alg: 'none', kid: KID })}.${b64(access())}.`;
  const hmacInput = `${b64({ alg: 'HS256', kid: KID })}.${b64(access())}`;
  const publicPem = pool.publicKey.export({ type: 'spki', format: 'pem' });
  const [header = '', , signature = ''] = jwt(access()).split('.');
  const refused: [string, string][] = [
    ['no token', ''],
    ['something that is not a JWT', 'sb_publishable_key'],
    ['a token signed by another key with our kid', jwt(access(), { key: foreign.privateKey })],
    [
      'a payload changed after signing',
      `${header}.${b64(access({ exp: now() + 9 }))}.${signature}`,
    ],
    ['alg none', unsigned],
    ['alg none with a signature part', `${unsigned}AA`],
    [
      'HS256 with the public key as the secret',
      `${hmacInput}.${createHmac('sha256', publicPem).update(hmacInput).digest('base64url')}`,
    ],
    ['an unknown kid', jwt(access(), { header: { kid: 'other' } })],
    ['no kid', jwt(access(), { header: { kid: undefined } })],
    ['an expired token', jwt(access({ exp: now() - 5 }))],
    ['a token without expiry', jwt(access({ exp: undefined }))],
    ['a token of another pool', jwt(access({ iss: `${ISSUER}x` }))],
    ['a token without issuer', jwt(access({ iss: undefined }))],
    ['another app client', jwt(access({ client_id: 'otherclient000000000000000' }))],
    ['no app client', jwt(access({ client_id: undefined }))],
    ['an ID token', jwt(access({ token_use: 'id', aud: WEB, client_id: undefined }))],
    ['a service token', jwt(access({ token_use: 'service', role: 'service_role' }))],
    ['the service role', jwt(access({ role: 'service_role' }))],
    ['the anon role', jwt(access({ role: 'anon' }))],
    ['no role', jwt(access({ role: undefined }))],
    ['no app_user_id', jwt(access({ app_user_id: undefined }))],
    ['an app_user_id that is not a uuid', jwt(access({ app_user_id: 'admin' }))],
    ['a huge token', jwt(access({ padding: 'x'.repeat(9000) }))],
  ];
  it.each(refused)('refuses %s without asking Cognito', async (_name, token) => {
    const { verify, calls } = setup();
    expect(await verify(token)).toBeNull();
    expect(calls).toEqual([]);
  });

  it.each([
    'NotAuthorizedException',
    'UserNotFoundException',
    'UserNotConfirmedException',
    'PasswordResetRequiredException',
  ])('refuses a valid token whose session is over (%s)', async (type) => {
    const { verify } = setup(() => ({ status: 400, body: { __type: type, message: 'no' } }));
    expect(await verify(jwt(access()))).toBeNull();
  });

  it.each([
    [400, 'TooManyRequestsException'],
    [400, 'ForbiddenException'],
    [500, 'InternalErrorException'],
    [503, undefined],
  ])('throws, without the token, when Cognito cannot tell (%i %s)', async (status, type) => {
    const { verify } = setup(() => ({ status, body: { __type: type } }));
    const token = jwt(access());
    const error = await verify(token).then(
      () => null,
      (reason: unknown) => reason as Error,
    );
    expect(error).toBeInstanceOf(Error);
    // The whole error, its cause and stack included.
    expect(inspect(error, { depth: 10 })).not.toContain(token);
  });

  it('throws when the keys cannot be read: never a user', async () => {
    const broken = setup(undefined, () =>
      Promise.resolve(new TextEncoder().encode('{"keys": 1}').buffer),
    );
    await expect(broken.verify(jwt(access()))).rejects.toThrow('not available');
    expect(broken.calls).toEqual([]);
  });

  it('an unknown kid does not lock out the good tokens', async () => {
    const { verify, jwksUris } = setup();
    const stranger = jwt(access(), { header: { kid: 'other' } });
    expect(await verify(stranger)).toBeNull();
    expect(await verify(jwt(access()))).toBe(USER);
    // Nor does it download the keys every time.
    await expect(verify(stranger)).rejects.toThrow('not available');
    expect(jwksUris).toHaveLength(1);
  });
});

describe('callerVerifierFromEnv', () => {
  it('needs a pool and only well-formed clients', () => {
    const env = { COGNITO_USER_POOL_ID: POOL, COGNITO_CLIENT_IDS: `${WEB},${MOBILE}` };
    expect(callerVerifierFromEnv(env)).toBeTypeOf('function');
    expect(callerVerifierFromEnv({})).toBeUndefined();
    expect(callerVerifierFromEnv({ ...env, COGNITO_CLIENT_IDS: '' })).toBeUndefined();
    expect(callerVerifierFromEnv({ ...env, COGNITO_CLIENT_IDS: `${WEB},` })).toBeUndefined();
    expect(
      callerVerifierFromEnv({ ...env, COGNITO_USER_POOL_ID: 'evil.example/x' }),
    ).toBeUndefined();
  });

  it('a secret can never choose the pool or the clients', () => {
    expect(isRuntimeOnly('COGNITO_USER_POOL_ID')).toBe(true);
    expect(isRuntimeOnly('COGNITO_CLIENT_IDS')).toBe(true);
  });
});

describe('callerCheckFor', () => {
  const env = (backend?: string) => (name: string) =>
    name === 'DATA_BACKEND' ? backend : undefined;

  it('is only for DATA_BACKEND=aws, and fails closed there without settings', async () => {
    const verify = () => Promise.resolve(USER);
    expect(callerCheckFor(env(), verify)).toBeUndefined();
    expect(callerCheckFor(env('supabase'), verify)).toBeUndefined();
    expect(callerCheckFor(env('aws'), verify)).toBe(verify);
    await expect(callerCheckFor(env('aws'), undefined)?.('token')).rejects.toThrow('missing');
  });
});

it('the catalog marks every function whose code asks who the caller is', () => {
  const source = (path: string) =>
    readFileSync(new URL(`../../../supabase/functions/${path}`, import.meta.url), 'utf8');
  for (const spec of EDGE_FUNCTIONS) {
    const code = source(`${spec.name}/handler.ts`);
    const asks = code.includes('callerIdOf(') || code.includes('handleCfdiUpload(');
    expect(Boolean(spec.checksCaller), spec.name).toBe(asks);
    // Nobody on Lambda asks Supabase Auth by itself.
    expect(code, spec.name).not.toContain('/auth/v1/user`');
  }
});

describe('the functions on Lambda with a Cognito session', () => {
  const DATA_URL = 'https://d111111abcdef8.cloudfront.net';
  const EDGE = 'edge-origin-secret-for-tests';
  const ID = '11111111-1111-4111-8111-111111111111';
  const step = { step: 'sign', tripId: ID, xmlSize: 10, pdfSize: 10 };
  const functions: [string, EdgeHandler, Record<string, unknown>][] = [
    ['trip-route-path', handleTripRoutePath, { tripId: ID }],
    ['shared-document-url', handleSharedDocumentUrl, { shareId: ID }],
    ['validate-carrier-cfdi', handleValidateCarrierCfdi, step],
    ['issue-client-cfdi', handleIssueClientCfdi, step],
  ];

  const event = (token: string, body: unknown) =>
    ({
      version: '2.0',
      rawPath: '/',
      rawQueryString: '',
      headers: {
        'content-type': 'application/json',
        [ORIGIN_SECRET_HEADER]: EDGE,
        authorization: `Bearer ${token}`,
      },
      isBase64Encoded: false,
      body: JSON.stringify(body),
      requestContext: { domainName: 'x.test', http: { method: 'POST', sourceIp: '203.0.113.1' } },
    }) as unknown as LambdaFunctionURLEvent;

  function run(handler: EdgeHandler, admin = false) {
    const { verify } = setup();
    const calls: { url: string; authorization: string | null; body: string }[] = [];
    const lines: string[] = [];
    const files = {
      presignGet: vi.fn(),
      presignPut: vi.fn(() => Promise.resolve({ url: 'https://s3.test/put', headers: {} })),
      head: vi.fn(),
      read: vi.fn(),
      confirm: vi.fn(),
    };
    const invoke = createLambdaHandler(handler, {
      name: 'test-function',
      kind: 'url',
      loadSecrets: () =>
        Promise.resolve({
          DATA_BACKEND: 'aws',
          STORAGE_BACKEND: 'aws',
          // Ignored: a secret cannot choose the pool.
          COGNITO_USER_POOL_ID: 'us-east-1_Other',
          [ORIGIN_SECRET_NAME]: EDGE,
        }),
      plainEnv: { DATA_URL, LOG_LEVEL: 'debug' },
      serviceToken: () => Promise.resolve('service-token'),
      verifyCaller: verify,
      files,
      fetch: (url, init) => {
        const rpc = url.slice(url.lastIndexOf('/') + 1);
        calls.push({
          url,
          authorization: new Headers(init.headers).get('authorization'),
          body: typeof init.body === 'string' ? init.body : '',
        });
        if (rpc === 'is_admin') return Promise.resolve(Response.json(admin));
        if (rpc === 'consume_rate_limit') return Promise.resolve(Response.json(0));
        return Promise.resolve(Response.json({ code: '42501' }, { status: 403 }));
      },
      sink: (_level, line) => lines.push(line),
    });
    return { invoke, calls, lines, files };
  }

  it.each(functions)(
    '%s refuses a forged session before anything else',
    async (_n, handler, body) => {
      const { invoke, calls, files } = run(handler);
      for (const token of [
        jwt(access(), { key: foreign.privateKey }),
        jwt(access({ exp: now() - 5 })),
        jwt(access({ token_use: 'id', aud: WEB })),
      ]) {
        const result = (await invoke(event(token, body))) as UrlResult;
        expect(result.statusCode).toBe(401);
        expect(result.headers?.['content-type']).toBe('application/json');
      }
      expect(calls).toEqual([]);
      expect(files.presignPut).not.toHaveBeenCalled();
    },
  );

  it.each(functions)(
    '%s takes a good one to PostgREST and never asks Supabase Auth',
    async (_n, handler, body) => {
      const { invoke, calls, lines } = run(handler);
      const token = jwt(access());
      const result = (await invoke(event(token, body))) as UrlResult;
      expect(result.statusCode).not.toBe(401);
      expect(calls.length).toBeGreaterThan(0);
      for (const call of calls) {
        expect(call.url.startsWith(`${DATA_URL}/rest/v1/rpc/`)).toBe(true);
        expect([`Bearer ${token}`, 'Bearer service-token']).toContain(call.authorization);
      }
      expect(lines.join('\n')).not.toContain(token);
    },
  );

  it('the service RPC gets the app_user_id of the token', async () => {
    const { invoke, calls } = run(handleSharedDocumentUrl);
    const result = (await invoke(event(jwt(access()), { shareId: ID }))) as UrlResult;
    expect(result.statusCode).toBe(404);
    const service = calls.find((call) =>
      call.url.endsWith('/authorize_shared_document_view_service'),
    );
    expect(service?.authorization).toBe('Bearer service-token');
    expect(JSON.parse(service?.body ?? '')).toEqual({ p_share_id: ID, p_user_id: USER });
  });

  it('issue-client-cfdi still asks Postgres for an admin with the second factor', async () => {
    const denied = run(handleIssueClientCfdi, false);
    const token = jwt(access());
    expect(await denied.invoke(event(token, step))).toMatchObject({ statusCode: 404 });
    // is_admin() with the caller's token: Postgres reads its aal and its role.
    expect(denied.calls.map((call) => [call.url, call.authorization])).toEqual([
      [`${DATA_URL}/rest/v1/rpc/is_admin`, `Bearer ${token}`],
    ]);
    expect(denied.files.presignPut).not.toHaveBeenCalled();

    const allowed = run(handleIssueClientCfdi, true);
    expect(await allowed.invoke(event(token, step))).toMatchObject({ statusCode: 200 });
    expect(allowed.files.presignPut).toHaveBeenCalledWith(expect.objectContaining({ owner: USER }));
  });
});
