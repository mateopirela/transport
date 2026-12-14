import { describe, expect, it, vi } from 'vitest';
import {
  parseRequest,
  publish,
  PUBLISH_CHANNEL,
  signedPublish,
  type PublisherDeps,
} from './core.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

function deps(answer: () => Promise<Response> | Response = () => Response.json({ failed: [] })) {
  const fetch = vi.fn(async () => answer());
  const log = vi.fn();
  const value: PublisherDeps = {
    httpDomain: 'abc.appsync-api.us-east-1.amazonaws.com',
    region: 'us-east-1',
    credentials: () =>
      Promise.resolve({
        accessKeyId: 'AKIDEXAMPLE',
        secretAccessKey: 'secret',
        sessionToken: 'tok',
      }),
    fetch: fetch as unknown as typeof globalThis.fetch,
    log,
  };
  return { value, fetch, log };
}

describe('realtime publisher', () => {
  it('accepts exactly the channels Postgres builds', () => {
    for (const channel of [
      `/chat/${A}`,
      `/user/${A}`,
      `/refresh/offers-load/${A}`,
      `/refresh/offers-carrier/${A}/${B}`,
      `/refresh/offers-negotiation/${A}`,
      `/refresh/pipeline-request/${A}`,
      `/refresh/pipeline-requests-of/${A}`,
      `/refresh/pipeline-steps/${A}`,
    ]) {
      expect(PUBLISH_CHANNEL.test(channel)).toBe(true);
    }
    for (const channel of [
      '/chat/*',
      `/chat/${A}/x`,
      `/refresh/offers-carrier/${A}`,
      `/refresh/offers-load/${A}/${B}`,
      `/refresh/other/${A}`,
      `/news/${A}`,
    ]) {
      expect(PUBLISH_CHANNEL.test(channel)).toBe(false);
    }
  });

  it('refuses a request with any unexpected part', () => {
    expect(parseRequest({ channels: [`/chat/${A}`], table: 'messages' })).toEqual({
      channels: [`/chat/${A}`],
      table: 'messages',
    });
    expect(parseRequest({ channels: [`/chat/${A}`], table: 'profiles' })).toBeNull();
    expect(parseRequest({ channels: [`/chat/${A}`, '/chat/*'], table: 'messages' })).toBeNull();
    expect(parseRequest({ channels: [], table: 'messages' })).toBeNull();
    expect(parseRequest({ channels: Array(21).fill(`/chat/${A}`), table: 'messages' })).toBeNull();
    expect(parseRequest(null)).toBeNull();
  });

  it('signs a POST /event with SigV4 for appsync and sends only a signal', async () => {
    const { url, init } = await signedPublish(`/chat/${A}`, 'messages', deps().value);
    expect(url).toBe('https://abc.appsync-api.us-east-1.amazonaws.com/event');
    const headers = init.headers as Record<string, string>;
    expect(headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/us-east-1\/appsync\/aws4_request, SignedHeaders=.*host.*, Signature=[0-9a-f]{64}$/u,
    );
    expect(headers['x-amz-security-token']).toBe('tok');
    expect(JSON.parse(init.body as string)).toEqual({
      channel: `/chat/${A}`,
      events: ['{"table":"messages"}'],
    });
  });

  it('publishes every channel and counts failures without naming them', async () => {
    let call = 0;
    const d = deps(() =>
      call++ === 0 ? Response.json({ failed: [] }) : new Response('', { status: 403 }),
    );
    const result = await publish(
      {
        channels: [`/refresh/offers-load/${A}`, `/refresh/offers-negotiation/${B}`],
        table: 'offers',
      },
      d.value,
    );
    expect(result).toEqual({ published: 1, failed: 1 });
    expect(d.fetch).toHaveBeenCalledTimes(2);
    const logged = JSON.stringify(d.log.mock.calls);
    expect(logged).not.toContain(A);
    expect(logged).not.toContain(B);
  });

  it('publishes nothing for an invalid request', async () => {
    const d = deps();
    expect(await publish({ channels: ['/chat/*'], table: 'messages' }, d.value)).toEqual({
      published: 0,
      failed: 0,
    });
    expect(d.fetch).not.toHaveBeenCalled();
  });
});
