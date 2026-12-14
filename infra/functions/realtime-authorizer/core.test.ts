import { describe, expect, it, vi } from 'vitest';
import {
  ALLOW_TTL_SECONDS,
  authorize,
  bareToken,
  parseDataUrl,
  SUBSCRIBE_CHANNEL,
  tokenExpiry,
  type AuthorizerDeps,
  type AuthorizerEvent,
} from './core.js';

const NOW = 1_800_000_000;
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (claims: Record<string, unknown>) => `${b64({ alg: 'RS256' })}.${b64(claims)}.c2ln`;
const TOKEN = jwt({ exp: NOW + 3600, token_use: 'access' });
const CONV = '11111111-1111-4111-8111-111111111111';
const USER = 'a2222222-2222-4222-8222-22222222222b';

function deps(answer: () => Promise<Response> | Response = () => Response.json(true)) {
  const fetch = vi.fn(async () => answer());
  const log = vi.fn();
  const value: AuthorizerDeps = {
    dataUrl: 'https://data.example.com',
    fetch: fetch as unknown as typeof globalThis.fetch,
    now: () => NOW,
    log,
  };
  return { value, fetch, log };
}

const subscribe = (channel: string, token = TOKEN): AuthorizerEvent => ({
  authorizationToken: token,
  requestContext: { operation: 'EVENT_SUBSCRIBE', channelNamespaceName: 'chat', channel },
});

describe('realtime authorizer', () => {
  it('asks Postgres with the user token on subscribe and caches a yes briefly', async () => {
    const d = deps();
    const result = await authorize(subscribe(`/chat/${CONV}`), d.value);
    expect(result).toEqual({ isAuthorized: true, ttlOverride: ALLOW_TTL_SECONDS });
    expect(d.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = d.fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://data.example.com/rest/v1/rpc/realtime_channel_allowed');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(init.body as string)).toEqual({ p_channel: `/chat/${CONV}` });
  });

  it('asks with no channel on connect', async () => {
    const d = deps();
    const result = await authorize(
      { authorizationToken: `Bearer ${TOKEN}`, requestContext: { operation: 'EVENT_CONNECT' } },
      d.value,
    );
    expect(result.isAuthorized).toBe(true);
    const [, init] = d.fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ p_channel: null });
  });

  it('denies, uncached, anything but a literal true', async () => {
    for (const answer of [
      () => Response.json(false),
      () => Response.json('true'),
      () => Response.json({ allowed: true }),
      () => new Response('not json', { status: 200 }),
      () => Response.json({ message: 'JWT expired' }, { status: 401 }),
      () => Response.json(true, { status: 500 }),
      () => Promise.reject(new Error('timeout')),
    ]) {
      expect(await authorize(subscribe(`/chat/${CONV}`), deps(answer).value)).toEqual({
        isAuthorized: false,
        ttlOverride: 0,
      });
    }
  });

  it('never authorizes publishing, without asking', async () => {
    const d = deps();
    const result = await authorize(
      {
        authorizationToken: TOKEN,
        requestContext: { operation: 'EVENT_PUBLISH', channel: `/user/${USER}` },
      },
      d.value,
    );
    expect(result.isAuthorized).toBe(false);
    expect(d.fetch).not.toHaveBeenCalled();
  });

  it('refuses wildcards and unknown channel shapes before asking', async () => {
    for (const channel of [
      '/chat/*',
      '/*',
      '/chat',
      `/chat/${CONV}/extra`,
      `/user/${USER.toUpperCase()}`,
      `/news/${CONV}`,
      `/refresh/offers-load/${CONV}/${CONV}/${CONV}`,
      `/refresh/offers_load/${CONV}`,
      `chat/${CONV}`,
    ]) {
      const d = deps();
      expect((await authorize(subscribe(channel), d.value)).isAuthorized).toBe(false);
      expect(d.fetch).not.toHaveBeenCalled();
    }
  });

  it('refuses missing, malformed and expired tokens before asking', async () => {
    for (const token of [
      '',
      'Bearer ',
      'not-a-jwt',
      `${TOKEN}.extra`,
      'a'.repeat(9000),
      jwt({ exp: NOW - 1 }),
    ]) {
      const d = deps();
      expect((await authorize(subscribe(`/chat/${CONV}`, token), d.value)).isAuthorized).toBe(
        false,
      );
      expect(d.fetch).not.toHaveBeenCalled();
    }
  });

  it('never caches past the token expiry', async () => {
    const result = await authorize(
      subscribe(`/chat/${CONV}`, jwt({ exp: NOW + 10 })),
      deps().value,
    );
    expect(result).toEqual({ isAuthorized: true, ttlOverride: 10 });
    const noExp = await authorize(subscribe(`/chat/${CONV}`, jwt({ sub: 'x' })), deps().value);
    expect(noExp).toEqual({ isAuthorized: true, ttlOverride: 0 });
  });

  it('logs neither the token nor the channel', async () => {
    const d = deps();
    await authorize(subscribe(`/chat/${CONV}`), d.value);
    await authorize(subscribe('/chat/*'), d.value);
    const logged = JSON.stringify(d.log.mock.calls);
    expect(logged).not.toContain(CONV);
    expect(logged).not.toContain(TOKEN.split('.')[1]);
  });
});

describe('helpers', () => {
  it('bareToken strips Bearer and keeps only JWT shapes', () => {
    expect(bareToken(`Bearer ${TOKEN}`)).toBe(TOKEN);
    expect(bareToken(TOKEN)).toBe(TOKEN);
    expect(bareToken(null)).toBeNull();
    expect(bareToken('a.b')).toBeNull();
  });

  it('tokenExpiry reads exp without verifying', () => {
    expect(tokenExpiry(jwt({ exp: 5 }))).toBe(5);
    expect(tokenExpiry('a.b.c')).toBeNull();
  });

  it('SUBSCRIBE_CHANNEL accepts every channel the clients build', () => {
    for (const channel of [
      `/chat/${CONV}`,
      `/user/${USER}`,
      `/refresh/offers-load/${CONV}`,
      `/refresh/offers-carrier/${CONV}/${USER}`,
      `/refresh/offers-negotiation/${CONV}`,
      `/refresh/pipeline-request/${CONV}`,
      `/refresh/pipeline-requests-of/${USER}`,
      `/refresh/pipeline-steps/${CONV}`,
    ]) {
      expect(SUBSCRIBE_CHANNEL.test(channel)).toBe(true);
    }
  });

  it('parseDataUrl takes https origins only', () => {
    expect(parseDataUrl('https://d1.cloudfront.net/')).toBe('https://d1.cloudfront.net');
    expect(parseDataUrl('http://d1.cloudfront.net')).toBeNull();
    expect(parseDataUrl('https://u:p@d1.cloudfront.net')).toBeNull();
    expect(parseDataUrl(undefined)).toBeNull();
  });
});
