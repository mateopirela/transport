import { describe, expect, it, vi } from 'vitest';

import {
  AWS_DATA_PLACEHOLDER_KEY,
  awsDataSession,
  createAwsDataFetch,
  resolveDataConfig,
  routeAwsDataClient,
} from './data-backend';

describe('resolveDataConfig', () => {
  it('keeps Supabase unless the AWS configuration is complete', () => {
    expect(resolveDataConfig(undefined, 'https://d1.cloudfront.net')).toEqual({
      backend: 'supabase',
    });
    expect(resolveDataConfig('supabase', 'https://d1.cloudfront.net')).toEqual({
      backend: 'supabase',
    });
    expect(resolveDataConfig('aws', '')).toEqual({ backend: 'supabase' });
    expect(resolveDataConfig('aws', 'not a url')).toEqual({ backend: 'supabase' });
    expect(resolveDataConfig('aws', 'http://d1.cloudfront.net')).toEqual({ backend: 'supabase' });
    expect(resolveDataConfig('aws', 'https://u:p@d1.cloudfront.net')).toEqual({
      backend: 'supabase',
    });
    expect(resolveDataConfig('aws', 'https://d1.cloudfront.net/rest/v1')).toEqual({
      backend: 'supabase',
    });
  });

  it('accepts the base URL of the data API', () => {
    expect(resolveDataConfig(' AWS ', 'https://d1.cloudfront.net/')).toEqual({
      backend: 'aws',
      url: 'https://d1.cloudfront.net',
    });
    expect(resolveDataConfig('aws', 'http://127.0.0.1:53380')).toEqual({
      backend: 'aws',
      url: 'http://127.0.0.1:53380',
    });
  });
});

describe('createAwsDataFetch', () => {
  const url = 'https://d1.cloudfront.net';
  const supabaseHeaders = {
    apikey: AWS_DATA_PLACEHOLDER_KEY,
    Authorization: `Bearer ${AWS_DATA_PLACEHOLDER_KEY}`,
    Prefer: 'count=exact',
  };

  function setup(token: string | null) {
    const send = vi.fn(
      async (_input: string | URL | Request, _init?: RequestInit) => new Response('[]'),
    );
    const wrapped = createAwsDataFetch({ url, accessToken: async () => token, fetch: send });
    const headersOf = (call = 0) => new Headers(send.mock.calls[call]?.[1]?.headers);
    return { send, wrapped, headersOf };
  }

  it('sends the Cognito access token instead of the placeholder key', async () => {
    const { wrapped, headersOf } = setup('access-token');
    await wrapped(`${url}/rest/v1/profiles?select=id`, { headers: supabaseHeaders });
    expect(headersOf().get('authorization')).toBe('Bearer access-token');
    expect(headersOf().get('apikey')).toBeNull();
    expect(headersOf().get('prefer')).toBe('count=exact');
  });

  it('sends the Cognito access token to the functions of the same URL (AWS15)', async () => {
    const { wrapped, headersOf } = setup('access-token');
    await wrapped(`${url}/functions/v1/trip-route-path`, {
      method: 'POST',
      headers: { apikey: AWS_DATA_PLACEHOLDER_KEY, 'content-type': 'application/json' },
    });
    expect(headersOf().get('authorization')).toBe('Bearer access-token');
    expect(headersOf().get('apikey')).toBeNull();
  });

  it('sends no token at all when nobody is signed in (anon)', async () => {
    const { wrapped, headersOf } = setup(null);
    await wrapped(`${url}/rest/v1/rpc/x`, { method: 'POST', headers: supabaseHeaders });
    expect(headersOf().get('authorization')).toBeNull();
    expect(headersOf().get('apikey')).toBeNull();
  });

  it('handles Request objects', async () => {
    const { wrapped, headersOf } = setup('t');
    await wrapped(new Request(`${url}/rest/v1/profiles`, { headers: supabaseHeaders }));
    expect(headersOf().get('authorization')).toBe('Bearer t');
    expect(headersOf().get('prefer')).toBe('count=exact');
  });

  it('never gives the token to another origin', async () => {
    const { wrapped, send } = setup('access-token');
    for (const other of [
      'https://evil.example/rest/v1/x',
      'https://d1.cloudfront.net.evil.example/rest/v1/x',
    ]) {
      await wrapped(other, { headers: supabaseHeaders });
    }
    for (const call of send.mock.calls) {
      expect(new Headers(call[1]?.headers).get('authorization')).toBe(
        `Bearer ${AWS_DATA_PLACEHOLDER_KEY}`,
      );
    }
  });
});

function jwt(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'RS256' })}.${part(claims)}.sig`;
}

const USER = 'A8000000-0000-4000-8000-00000000000A';
const ACCESS = jwt({ token_use: 'access', app_user_id: USER, role: 'authenticated' });

describe('awsDataSession', () => {
  it('gives the access token and its platform user', () => {
    expect(awsDataSession(ACCESS)).toEqual({
      access_token: ACCESS,
      user: { id: USER.toLowerCase() },
    });
  });

  it('is null for no token, an ID token or a token without a platform user', () => {
    expect(awsDataSession(null)).toBeNull();
    expect(awsDataSession(jwt({ token_use: 'id', app_user_id: USER }))).toBeNull();
    expect(awsDataSession(jwt({ token_use: 'access' }))).toBeNull();
    expect(awsDataSession(jwt({ token_use: 'access', app_user_id: 'x' }))).toBeNull();
    expect(awsDataSession('not a token')).toBeNull();
  });
});

describe('routeAwsDataClient', () => {
  function fakeClient(name: string) {
    return {
      name,
      from(table: string) {
        return `${this.name}:from:${table}`;
      },
      rpc: (fn: string) => `${name}:rpc:${fn}`,
      schema: (schema: string) => `${name}:schema:${schema}`,
      storage: { owner: name },
      functions: { owner: name },
      channel: (topic: string) => `${name}:channel:${topic}`,
      auth: {
        owner: name,
        getSession: () => Promise.resolve({ data: { session: { access_token: name } } }),
        onAuthStateChange: () => `${name}:onAuthStateChange`,
        signUp() {
          return `${this.owner}:signUp`;
        },
      },
    };
  }

  it('sends data to AWS and the rest to Supabase', () => {
    const client = routeAwsDataClient(fakeClient('aws'), {
      accessToken: () => Promise.resolve(ACCESS),
      supabase: fakeClient('supabase'),
    });
    expect(client.from('profiles')).toBe('aws:from:profiles');
    expect(client.rpc('f')).toBe('aws:rpc:f');
    expect(client.schema('public')).toBe('aws:schema:public');
    expect(client.storage.owner).toBe('supabase');
    // AWS15: the Lambdas behind the same URL (`<DATA_URL>/functions/v1`).
    expect(client.functions.owner).toBe('aws');
    expect(client.channel('t')).toBe('supabase:channel:t');
    expect(client.auth.signUp()).toBe('supabase:signUp');
    // Session events never come from a Supabase session left on the device.
    expect(client.auth.onAuthStateChange()).toBe('aws:onAuthStateChange');
  });

  it('answers getSession with the Cognito access token, or none', async () => {
    let token: string | null = ACCESS;
    const client = routeAwsDataClient(fakeClient('aws'), {
      accessToken: () => Promise.resolve(token),
      supabase: fakeClient('supabase'),
    });
    await expect(client.auth.getSession()).resolves.toEqual({
      data: { session: { access_token: ACCESS, user: { id: USER.toLowerCase() } } },
      error: null,
    });
    token = null;
    await expect(client.auth.getSession()).resolves.toEqual({
      data: { session: null },
      error: null,
    });
  });

  it('keeps everything on AWS without a Supabase client', () => {
    const client = routeAwsDataClient(fakeClient('aws'), {
      accessToken: () => Promise.resolve(null),
      supabase: null,
    });
    expect(client.storage.owner).toBe('aws');
    expect(client.auth.signUp()).toBe('aws:signUp');
  });
});
