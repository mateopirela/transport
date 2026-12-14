import { describe, expect, it, vi } from 'vitest';

import { AWS_DATA_PLACEHOLDER_KEY, createAwsDataFetch, resolveDataConfig } from './data-backend';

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
