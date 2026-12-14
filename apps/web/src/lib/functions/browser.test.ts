import { afterEach, describe, expect, it, vi } from 'vitest';

type Selected =
  { backend: 'supabase' } | { backend: 'aws'; target: { url: string; accessToken: string } | null };
const target = vi.hoisted(() => ({
  value: { backend: 'supabase' } as Selected | Error,
}));
vi.mock('./actions', () => ({
  functionsBackend: () =>
    target.value instanceof Error ? Promise.reject(target.value) : Promise.resolve(target.value),
}));
vi.mock('../supabase/browser', () => ({ createBrowserSupabase: () => ({ kind: 'supabase' }) }));

import { browserFunctionsCaller } from './browser';

describe('browserFunctionsCaller', () => {
  afterEach(() => {
    target.value = { backend: 'supabase' };
    vi.unstubAllGlobals();
  });

  it('never falls back to Supabase when data is on AWS without a session', async () => {
    target.value = { backend: 'aws', target: null };
    expect(await browserFunctionsCaller()).toBeNull();
  });

  it('does not call anything when the server cannot say which backend is in use', async () => {
    target.value = new Error('network');
    expect(await browserFunctionsCaller()).toBeNull();
  });

  it('keeps the Supabase browser client while data is not on AWS', async () => {
    expect(await browserFunctionsCaller()).toEqual({ kind: 'supabase' });
  });

  it('calls <DATA_URL>/functions/v1/<name> with the Cognito token on AWS (AWS15)', async () => {
    target.value = {
      backend: 'aws',
      target: { url: 'https://d1.cloudfront.net', accessToken: 'cognito-access' },
    };
    const send = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) =>
      Promise.resolve(
        new Response(JSON.stringify({ source: 'road' }), {
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    vi.stubGlobal('fetch', send);
    const caller = await browserFunctionsCaller();
    if (!caller) throw new Error('no caller');
    const { data, error } = await caller.functions.invoke<{ source: string }>('trip-route-path', {
      body: { tripId: 't1' },
    });
    expect(error).toBeNull();
    expect(data).toEqual({ source: 'road' });
    const [input, init] = send.mock.calls[0] ?? [];
    expect(String(input)).toBe('https://d1.cloudfront.net/functions/v1/trip-route-path');
    const headers = new Headers(init?.headers);
    expect(headers.get('authorization')).toBe('Bearer cognito-access');
    expect(headers.get('apikey')).toBeNull();
  });
});
