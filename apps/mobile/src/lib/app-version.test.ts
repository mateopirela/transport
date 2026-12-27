import { afterEach, describe, expect, it, vi } from 'vitest';

import { checkRequiredUpdate, VERSION_CHECK_TIMEOUT_MS } from './app-version';

type Client = Parameters<typeof checkRequiredUpdate>[0];

function client(answer: (signal: AbortSignal) => Promise<unknown>) {
  const rpc = vi.fn(() => ({ abortSignal: answer }));
  return { rpc, client: { rpc } as unknown as Client };
}
const answers = (data: unknown, error: unknown = null) =>
  client(() => Promise.resolve({ data, error }));
const url = 'https://play.google.com/store/apps/details?id=mx.transport.app';

afterEach(() => {
  vi.useRealTimers();
});

describe('checkRequiredUpdate (AWS17)', () => {
  it('asks for its platform and reports an older version with where to update', async () => {
    const server = answers({ minVersion: '0.10.0', updateUrl: url });
    expect(await checkRequiredUpdate(server.client, 'android', '0.9.0')).toEqual({
      version: '0.9.0',
      minVersion: '0.10.0',
      updateUrl: url,
    });
    expect(server.rpc).toHaveBeenCalledWith('mobile_app_requirements', { p_platform: 'android' });
  });

  it('lets in the minimum version, a newer one and everyone without a minimum', async () => {
    const least = answers({ minVersion: '0.2.0', updateUrl: null }).client;
    expect(await checkRequiredUpdate(least, 'ios', '0.2.0')).toBeNull();
    expect(await checkRequiredUpdate(least, 'ios', '1.0.0')).toBeNull();
    expect(await checkRequiredUpdate(least, 'ios', undefined)).toBeNull();
    const none = answers({ minVersion: null, updateUrl: null }).client;
    expect(await checkRequiredUpdate(none, 'ios', '0.1.0')).toBeNull();
  });

  it('has no answer when the request fails, so nothing changes', async () => {
    const failed = answers(null, { code: 'PGRST202', message: 'not found' }).client;
    expect(await checkRequiredUpdate(failed, 'ios', '0.1.0')).toBeUndefined();
    const odd = answers('<html>').client;
    expect(await checkRequiredUpdate(odd, 'ios', '0.1.0')).toBeUndefined();
    const offline = client(() => Promise.reject(new Error('Network request failed'))).client;
    expect(await checkRequiredUpdate(offline, 'ios', '0.1.0')).toBeUndefined();
  });

  it('gives up after the timeout', async () => {
    vi.useFakeTimers();
    const slow = client(
      (signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            reject(new Error('aborted'));
          });
        }),
    ).client;
    const result = checkRequiredUpdate(slow, 'ios', '0.1.0');
    await vi.advanceTimersByTimeAsync(VERSION_CHECK_TIMEOUT_MS);
    expect(await result).toBeUndefined();
  });
});
