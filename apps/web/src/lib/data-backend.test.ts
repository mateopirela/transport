import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  awsViewerClaims,
  cognitoViewerClaims,
  createAwsDataClient,
  webDataConfig,
} from './data-backend';

const USER = 'a8000000-0000-4000-8000-00000000000a';
const NOW = 1_800_000_000;

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'RS256', kid: 'k1' })}.${part(claims)}.signature`;
}

const access = (extra: Record<string, unknown> = {}) =>
  token({
    token_use: 'access',
    role: 'authenticated',
    app_user_id: USER,
    aal: 'aal2',
    origin_jti: 'session-1',
    auth_time: NOW - 100,
    exp: NOW + 3600,
    ...extra,
  });

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('webDataConfig', () => {
  it('stays on Supabase unless both Cognito and the AWS data API are set', () => {
    vi.stubEnv('DATA_BACKEND', 'aws');
    vi.stubEnv('DATA_URL', 'https://d1.cloudfront.net');
    vi.stubEnv('AUTH_BACKEND', '');
    expect(webDataConfig()).toEqual({ backend: 'supabase' });
    vi.stubEnv('AUTH_BACKEND', 'cognito');
    expect(webDataConfig()).toEqual({ backend: 'aws', url: 'https://d1.cloudfront.net' });
    vi.stubEnv('DATA_URL', '');
    expect(webDataConfig()).toEqual({ backend: 'supabase' });
  });
});

describe('cognitoViewerClaims', () => {
  it('maps a Cognito access token to the claims loadViewer reads', () => {
    expect(cognitoViewerClaims(access(), NOW)).toEqual({
      sub: USER,
      aal: 'aal2',
      session_id: 'session-1',
      amr: [{ method: 'password', timestamp: NOW - 100 }],
    });
    expect(cognitoViewerClaims(access({ aal: 'aal3' }), NOW)?.aal).toBe('aal1');
  });

  it('refuses ID tokens, expired tokens and tokens without a platform user', () => {
    expect(cognitoViewerClaims(access({ token_use: 'id' }), NOW)).toBeNull();
    expect(cognitoViewerClaims(access({ exp: NOW }), NOW)).toBeNull();
    expect(cognitoViewerClaims(access({ app_user_id: undefined }), NOW)).toBeNull();
    expect(cognitoViewerClaims(access({ app_user_id: 'nope' }), NOW)).toBeNull();
    expect(cognitoViewerClaims('not-a-jwt', NOW)).toBeNull();
  });
});

describe('createAwsDataClient', () => {
  it('sends queries to the AWS API with the access token, without the placeholder key', async () => {
    const calls: { url: string; headers: Headers }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), headers: new Headers(init?.headers) });
        return new Response('[]', { headers: { 'content-type': 'application/json' } });
      }),
    );
    const client = createAwsDataClient('https://d1.cloudfront.net', async () => 'the-token');
    await client.from('profiles').select('id');
    expect(calls[0]?.url).toBe('https://d1.cloudfront.net/rest/v1/profiles?select=id');
    expect(calls[0]?.headers.get('authorization')).toBe('Bearer the-token');
    expect(calls[0]?.headers.get('apikey')).toBeNull();
    vi.unstubAllGlobals();
  });

  it('gives loadViewer the claims of its token, or none when signed out', async () => {
    const signedOut = createAwsDataClient('https://d1.cloudfront.net', async () => null);
    expect(await awsViewerClaims(signedOut)?.()).toBeNull();
    const signedIn = createAwsDataClient('https://d1.cloudfront.net', async () =>
      access({ exp: Math.floor(Date.now() / 1000) + 600 }),
    );
    expect((await awsViewerClaims(signedIn)?.())?.sub).toBe(USER);
  });
});
