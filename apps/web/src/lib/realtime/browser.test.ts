import type * as Shared from '@transport/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

const realtimeAccessToken = vi.fn<() => Promise<string | null>>();
vi.mock('./actions', () => ({ realtimeAccessToken: () => realtimeAccessToken() }));

const subscribe = vi.fn(() => vi.fn());
vi.mock('@transport/shared', async (original) => ({
  ...(await original<typeof Shared>()),
  createRealtimeClient: vi.fn(() => ({ subscribe, close: vi.fn() })),
}));

const CHANNEL = '/chat/11111111-1111-4111-8111-111111111111';
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function load(host: string | undefined) {
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_REALTIME_HOST', host ?? '');
  return import('./browser');
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('subscribeRealtime', () => {
  it('keeps Supabase Realtime, without asking the server, when REALTIME_HOST is unset (production)', async () => {
    const { subscribeRealtime } = await load(undefined);
    const stop = vi.fn();
    const supabase = vi.fn(() => stop);
    const cleanup = subscribeRealtime(CHANNEL, { onSignal: vi.fn() }, supabase);
    expect(supabase).toHaveBeenCalledTimes(1);
    expect(realtimeAccessToken).not.toHaveBeenCalled();
    cleanup();
    expect(stop).toHaveBeenCalled();
  });

  it('keeps Supabase Realtime when the server says the data is not on AWS', async () => {
    realtimeAccessToken.mockResolvedValue(null);
    const { subscribeRealtime } = await load('abc.appsync-api.us-east-1.amazonaws.com');
    const supabase = vi.fn(() => vi.fn());
    subscribeRealtime(CHANNEL, { onSignal: vi.fn() }, supabase);
    await tick();
    expect(supabase).toHaveBeenCalledTimes(1);
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('follows the AppSync channel on AWS and never opens Supabase Realtime', async () => {
    realtimeAccessToken.mockResolvedValue('a.b.c');
    const { subscribeRealtime } = await load('abc.appsync-api.us-east-1.amazonaws.com');
    const supabase = vi.fn(() => vi.fn());
    subscribeRealtime(CHANNEL, { onSignal: vi.fn() }, supabase);
    await tick();
    expect(supabase).not.toHaveBeenCalled();
    expect(subscribe).toHaveBeenCalledWith(CHANNEL, expect.anything());
  });
});
