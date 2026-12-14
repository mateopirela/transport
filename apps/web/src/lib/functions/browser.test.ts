import { afterEach, describe, expect, it, vi } from 'vitest';

const target = vi.hoisted(() => ({
  value: null as { url: string; accessToken: string } | null,
}));
vi.mock('./actions', () => ({ awsFunctionsTarget: () => Promise.resolve(target.value) }));
vi.mock('../supabase/browser', () => ({ createBrowserSupabase: () => ({ kind: 'supabase' }) }));

import { browserFunctionsCaller } from './browser';

describe('browserFunctionsCaller', () => {
  afterEach(() => {
    target.value = null;
    vi.unstubAllGlobals();
  });

  it('keeps the Supabase browser client while data is not on AWS', async () => {
    expect(await browserFunctionsCaller()).toEqual({ kind: 'supabase' });
  });

  it('calls <DATA_URL>/functions/v1/<name> with the Cognito token on AWS (AWS15)', async () => {
    target.value = { url: 'https://d1.cloudfront.net', accessToken: 'cognito-access' };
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
