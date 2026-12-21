import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => ({
  backend: { backend: 'aws', url: 'https://d1.cloudfront.net' } as
    { backend: 'supabase' } | { backend: 'aws'; url: string } | null,
}));
const invoke = vi.hoisted(() => vi.fn());
vi.mock('../functions/actions', () => ({
  functionsBackend: () =>
    server.backend ? Promise.resolve(server.backend) : Promise.reject(new Error('network')),
}));
vi.mock('../supabase/browser', () => ({
  createBrowserSupabase: () => ({ functions: { invoke } }),
}));

import { redeemInvitation } from './redeem';

const body = { token: 'a'.repeat(43), password: 'camion2026' };

function stubFetch(answer: () => Response) {
  const send = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => Promise.resolve(answer()));
  vi.stubGlobal('fetch', send);
  return send;
}

describe('redeemInvitation', () => {
  beforeEach(() => {
    server.backend = { backend: 'aws', url: 'https://d1.cloudfront.net' };
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    invoke.mockReset();
  });

  it('calls the Lambda from the browser, without a session, with the data on AWS (AWS22)', async () => {
    const send = stubFetch(() => Response.json({ kind: 'operator', email: 'x@y.z' }));
    expect(await redeemInvitation(body)).toEqual({ ok: true, kind: 'operator', email: 'x@y.z' });
    const [input, init] = send.mock.calls[0] ?? [];
    expect(String(input)).toBe('https://d1.cloudfront.net/functions/v1/redeem-invitation');
    expect(JSON.parse(String(init?.body))).toEqual(body);
    expect(new Headers(init?.headers).get('authorization')).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('redeems a client employee invitation with only the token and the password', async () => {
    const send = stubFetch(() => Response.json({ kind: 'client_employee', email: 'ana@empresa.mx' }));
    expect(await redeemInvitation(body)).toEqual({
      ok: true,
      kind: 'client_employee',
      email: 'ana@empresa.mx',
    });
    const [, init] = send.mock.calls[0] ?? [];
    expect(JSON.parse(String(init?.body))).toEqual(body);
    expect(new Headers(init?.headers).get('authorization')).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('redeems a client employee invitation through the Edge Function of Supabase', async () => {
    server.backend = { backend: 'supabase' };
    const send = stubFetch(() => Response.json({}));
    invoke.mockResolvedValue({ data: { kind: 'client_employee' }, error: null });
    expect(await redeemInvitation(body)).toEqual({ ok: true, kind: 'client_employee' });
    expect(invoke).toHaveBeenCalledWith('redeem-invitation', { body });
    expect(send).not.toHaveBeenCalled();
  });

  it('treats an expired or revoked client invitation as invalid without leaking the reason', async () => {
    stubFetch(() => Response.json({ error: 'invalid_invitation' }, { status: 404 }));
    expect(await redeemInvitation(body)).toEqual({ ok: false, error: 'invalid' });
  });

  it.each([
    ['invalid_invitation', 404, 'invalid'],
    ['phone_taken', 409, 'phoneTaken'],
    ['redeem_in_progress', 409, 'inProgress'],
    ['password_rejected', 400, 'passwordRejected'],
    ['upstream_error', 502, 'generic'],
  ])('explains %s', async (error, status, key) => {
    stubFetch(() => Response.json({ error }, { status }));
    expect(await redeemInvitation(body)).toEqual({ ok: false, error: key });
  });

  it('keeps the Edge Function of Supabase while the data is there', async () => {
    server.backend = { backend: 'supabase' };
    const send = stubFetch(() => Response.json({}));
    invoke.mockResolvedValue({ data: { kind: 'operator_access_reset' }, error: null });
    expect(await redeemInvitation(body)).toEqual({ ok: true, kind: 'operator_access_reset' });
    expect(invoke).toHaveBeenCalledWith('redeem-invitation', { body });
    expect(send).not.toHaveBeenCalled();
  });

  it('calls nothing when the server cannot say which backend is in use', async () => {
    server.backend = null;
    const send = stubFetch(() => Response.json({}));
    expect(await redeemInvitation(body)).toEqual({ ok: false, error: 'generic' });
    expect(send).not.toHaveBeenCalled();
  });
});
