import type * as Shared from '@transport/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

const realtimeAccessToken = vi.fn<() => Promise<string | null>>();
const realtimeIsOnAws = vi.fn<() => Promise<boolean>>();
vi.mock('./actions', () => ({
  realtimeAccessToken: () => realtimeAccessToken(),
  realtimeIsOnAws: () => realtimeIsOnAws(),
}));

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
    expect(realtimeIsOnAws).not.toHaveBeenCalled();
    cleanup();
    expect(stop).toHaveBeenCalled();
  });

  it('keeps Supabase Realtime when the server says the data is not on AWS', async () => {
    realtimeIsOnAws.mockResolvedValue(false);
    const { subscribeRealtime } = await load('abc.appsync-api.us-east-1.amazonaws.com');
    const supabase = vi.fn(() => vi.fn());
    subscribeRealtime(CHANNEL, { onSignal: vi.fn() }, supabase);
    await tick();
    expect(supabase).toHaveBeenCalledTimes(1);
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('follows the AppSync channel on AWS and never opens Supabase Realtime', async () => {
    realtimeIsOnAws.mockResolvedValue(true);
    const { subscribeRealtime } = await load('abc.appsync-api.us-east-1.amazonaws.com');
    const supabase = vi.fn(() => vi.fn());
    subscribeRealtime(CHANNEL, { onSignal: vi.fn() }, supabase);
    await tick();
    expect(supabase).not.toHaveBeenCalled();
    expect(subscribe).toHaveBeenCalledWith(CHANNEL, expect.anything());
  });

  it('stays on AppSync when a token fails to refresh (the backend is configuration)', async () => {
    realtimeIsOnAws.mockResolvedValue(true);
    realtimeAccessToken.mockResolvedValue(null);
    const { subscribeRealtime } = await load('abc.appsync-api.us-east-1.amazonaws.com');
    const supabase = vi.fn(() => vi.fn());
    subscribeRealtime(CHANNEL, { onSignal: vi.fn() }, supabase);
    await tick();
    subscribeRealtime(CHANNEL, { onSignal: vi.fn() }, supabase);
    await tick();
    expect(supabase).not.toHaveBeenCalled();
    expect(subscribe).toHaveBeenCalledTimes(2);
    expect(realtimeIsOnAws).toHaveBeenCalledTimes(1);
  });

  it('asks again when the server could not say where realtime is', async () => {
    vi.useFakeTimers();
    try {
      realtimeIsOnAws.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(true);
      const { subscribeRealtime, BACKEND_RETRY_MS } = await load(
        'abc.appsync-api.us-east-1.amazonaws.com',
      );
      const supabase = vi.fn(() => vi.fn());
      subscribeRealtime(CHANNEL, { onSignal: vi.fn() }, supabase);
      await vi.advanceTimersByTimeAsync(0);
      expect(subscribe).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(BACKEND_RETRY_MS);
      expect(realtimeIsOnAws).toHaveBeenCalledTimes(2);
      expect(subscribe).toHaveBeenCalledWith(CHANNEL, expect.anything());
      expect(supabase).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
