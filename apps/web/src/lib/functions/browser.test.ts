import { afterEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => ({
  backend: { backend: 'supabase' } as { backend: 'supabase' } | { backend: 'aws'; url: string },
  fails: false,
}));
vi.mock('./actions', () => ({
  functionsBackend: () =>
    server.fails ? Promise.reject(new Error('network')) : Promise.resolve(server.backend),
}));
vi.mock('../supabase/browser', () => ({ createBrowserSupabase: () => ({ kind: 'supabase' }) }));

import { browserFunctionsCaller, publicFunctionsCaller } from './browser';

const onAws = { backend: 'aws', url: 'https://d1.cloudfront.net' } as const;

function stubFetch(answer: () => Response) {
  const send = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => Promise.resolve(answer()));
  vi.stubGlobal('fetch', send);
  return send;
}

describe('browserFunctionsCaller', () => {
  afterEach(() => {
    server.backend = { backend: 'supabase' };
    server.fails = false;
    vi.unstubAllGlobals();
  });

  it('does not call anything when the server cannot say which backend is in use', async () => {
    server.fails = true;
    expect(await browserFunctionsCaller()).toBeNull();
    expect(await publicFunctionsCaller()).toBeNull();
  });

  it('keeps the Supabase browser client while data is not on AWS', async () => {
    expect(await browserFunctionsCaller()).toEqual({ kind: 'supabase' });
    expect(await publicFunctionsCaller()).toEqual({ kind: 'supabase' });
  });

  it('goes through this site on AWS, without a token (AWS20)', async () => {
    server.backend = onAws;
    const send = stubFetch(() => Response.json({ source: 'road' }));
    const caller = await browserFunctionsCaller();
    const result = await caller?.functions.invoke('trip-route-path', { body: { tripId: 't1' } });
    expect(result).toMatchObject({ data: { source: 'road' }, error: null });
    expect(send).toHaveBeenCalledTimes(1);
    const [input, init] = send.mock.calls[0] ?? [];
    expect(input).toBe('/api/funciones');
    expect(JSON.parse(String(init?.body))).toEqual({
      name: 'trip-route-path',
      body: { tripId: 't1' },
    });
    expect(new Headers(init?.headers).get('authorization')).toBeNull();
  });

  it('gives the status and body of a refusal, like Supabase', async () => {
    server.backend = onAws;
    stubFetch(() => Response.json({ error: 'invalid_cfdi' }, { status: 422 }));
    const caller = await browserFunctionsCaller();
    const result = await caller?.functions.invoke('validate-carrier-cfdi', { body: {} });
    const context = (result?.error as { context?: unknown }).context as Response;
    expect([context.status, await context.json()]).toEqual([422, { error: 'invalid_cfdi' }]);
  });

  it('never sends a file through this site', async () => {
    server.backend = onAws;
    const send = stubFetch(() => Response.json({}));
    const caller = await browserFunctionsCaller();
    const result = await caller?.functions.invoke('issue-client-cfdi', { body: new FormData() });
    expect(result?.error).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
  });

  it('calls a function without a session at <DATA_URL>/functions/v1/<name>, as anon', async () => {
    server.backend = onAws;
    const send = stubFetch(() => Response.json({ kind: 'operator' }));
    const caller = await publicFunctionsCaller();
    const result = await caller?.functions.invoke('redeem-invitation', { body: { token: 't' } });
    expect(result?.data).toEqual({ kind: 'operator' });
    const [input, init] = send.mock.calls[0] ?? [];
    expect(String(input)).toBe('https://d1.cloudfront.net/functions/v1/redeem-invitation');
    const headers = new Headers(init?.headers);
    expect(headers.get('authorization')).toBeNull();
    expect(headers.get('apikey')).toBeNull();
  });
});
