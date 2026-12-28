import { EMAIL_CHANGE_KEY, emailChangeCopy } from '@transport/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The answers of Supabase Auth 2.197 to each call, as seen on the local stack.
const auth = vi.hoisted(() => ({
  getUser: vi.fn(),
  updateUser: vi.fn(),
  refreshSession: vi.fn(),
}));
const anon = vi.hoisted(() => ({ verifyOtp: vi.fn(), signOut: vi.fn() }));
const viewer = vi.hoisted(() => ({
  current: null as {
    aal: string;
    client: { principal: boolean; active: boolean; permissions: never[] } | null;
  } | null,
}));
const later = vi.hoisted(() => [] as (() => Promise<void>)[]);

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers({ origin: 'https://transport.mx' })),
  cookies: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`redirect ${path}`);
  },
}));
vi.mock('next/server', () => ({ after: (task: () => Promise<void>) => later.push(task) }));
vi.mock('../supabase/server', () => ({ createClient: () => Promise.resolve({ auth }) }));
vi.mock('../supabase/anon', () => ({ createAnonClient: () => ({ auth: anon }) }));
vi.mock('../viewer', () => ({ loadViewer: () => Promise.resolve(viewer.current) }));

import { confirmEmailChangeCode, confirmEmailChangeLink, requestEmailChange } from './email-change';

const c = emailChangeCopy;
const form = (entries: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(entries)) data.set(name, value);
  return data;
};
const user = (extra: object = {}) => ({
  data: { user: { email: 'julia@empresa.mx', user_metadata: {}, ...extra } },
});
const requested = () => ({
  user_metadata: { [EMAIL_CHANGE_KEY]: { email: 'nueva@empresa.mx', at: Date.now() - 70_000 } },
});

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', '');
  vi.stubEnv('AUTH_BACKEND', '');
  later.length = 0;
  for (const mock of [...Object.values(auth), ...Object.values(anon)]) mock.mockReset();
  viewer.current = { aal: 'aal1', client: { principal: false, active: true, permissions: [] } };
  auth.getUser.mockResolvedValue(user());
  auth.updateUser.mockResolvedValue({ error: null });
  auth.refreshSession.mockResolvedValue({ error: null });
  anon.signOut.mockResolvedValue({ error: null });
});

describe('requestEmailChange', () => {
  it('answers before asking Auth, the same for a free and for a taken address', async () => {
    const silent = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const answers = [];
    for (const error of [null, { code: 'email_exists' }]) {
      auth.updateUser.mockReset();
      later.length = 0;
      auth.updateUser.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error });
      answers.push(await requestEmailChange({}, form({ email: 'Nueva@empresa.mx' })));
      // So far, only the request kept in the metadata of the account.
      expect(auth.updateUser).toHaveBeenCalledTimes(1);
      expect(auth.updateUser).toHaveBeenLastCalledWith({
        data: { [EMAIL_CHANGE_KEY]: { email: 'nueva@empresa.mx', at: expect.any(Number) } },
      });
      await Promise.all(later.map((task) => task()));
      expect(auth.updateUser).toHaveBeenLastCalledWith(
        { email: 'nueva@empresa.mx' },
        { emailRedirectTo: 'https://transport.mx/confirmar-correo' },
      );
    }
    expect(answers).toEqual([{}, {}]);
    expect(silent).not.toHaveBeenCalled();
    silent.mockRestore();
  });

  it('logs that a message could not be sent, without the address', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    auth.updateUser
      .mockResolvedValueOnce({ error: null })
      .mockResolvedValueOnce({ error: { code: 'over_email_send_rate_limit' } });
    expect(await requestEmailChange({}, form({ email: 'nueva@empresa.mx' }))).toEqual({});
    await Promise.all(later.map((task) => task()));
    expect(log).toHaveBeenCalledWith('Email change not sent', 'over_email_send_rate_limit');
    log.mockRestore();
  });

  it('keeps what was typed when it refuses, and asks Auth nothing', async () => {
    auth.getUser.mockResolvedValue(
      user({ user_metadata: { [EMAIL_CHANGE_KEY]: { email: 'a@b.mx', at: Date.now() } } }),
    );
    const state = await requestEmailChange({}, form({ email: 'otra@empresa.mx' }));
    expect(state.values).toEqual({ email: 'otra@empresa.mx' });
    expect(state.fieldErrors?.email).toMatch(/^Espera \d+ segundos/u);
    const invalid = await requestEmailChange({}, form({ email: 'otra' }));
    expect(invalid.values).toEqual({ email: 'otra' });
    expect(auth.updateUser).not.toHaveBeenCalled();
    expect(later).toHaveLength(0);
  });

  it('is only for an active employee of a client, with Supabase Auth', async () => {
    const data = () => form({ email: 'nueva@empresa.mx' });
    for (const client of [null, { principal: true, active: true, permissions: [] as never[] }]) {
      viewer.current = { aal: 'aal2', client };
      expect((await requestEmailChange({}, data())).error).toBe(c.errors.notAllowed);
    }
    viewer.current = { aal: 'aal1', client: { principal: false, active: true, permissions: [] } };
    vi.stubEnv('AUTH_BACKEND', 'cognito');
    expect((await requestEmailChange({}, data())).error).toBe(c.errors.notAllowed);
    viewer.current = null;
    await expect(requestEmailChange({}, data())).rejects.toThrow('redirect /login');
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it('says so when the account has a second factor this session did not confirm', async () => {
    auth.getUser.mockResolvedValue(user({ factors: [{ status: 'verified' }] }));
    const state = await requestEmailChange({}, form({ email: 'nueva@empresa.mx' }));
    expect(state.error).toBe(c.errors.secondFactor);
    expect(auth.updateUser).not.toHaveBeenCalled();
  });
});

describe('confirmEmailChangeCode', () => {
  beforeEach(() => auth.getUser.mockResolvedValue(user(requested())));

  it('confirms one address and waits for the other', async () => {
    anon.verifyOtp.mockResolvedValue({ data: { session: null }, error: null });
    const state = await confirmEmailChangeCode({}, form({ side: 'new', code: '123456' }));
    expect(state).toEqual({ message: c.half });
    expect(anon.verifyOtp).toHaveBeenCalledWith({
      type: 'email_change',
      email: 'nueva@empresa.mx',
      token: '123456',
    });
    expect(auth.refreshSession).not.toHaveBeenCalled();
  });

  it('with the second one, closes the session Auth opened and renews its own', async () => {
    anon.verifyOtp.mockResolvedValue({ data: { session: {} }, error: null });
    await expect(
      confirmEmailChangeCode({}, form({ side: 'current', code: '123456' })),
    ).rejects.toThrow('redirect /cliente/cuenta?cambio=listo');
    expect(anon.verifyOtp.mock.calls[0]?.[0]).toMatchObject({ email: 'julia@empresa.mx' });
    expect(anon.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(auth.refreshSession).toHaveBeenCalled();
  });

  it('answers the same to a wrong, used or never sent code, and keeps it', async () => {
    anon.verifyOtp.mockResolvedValue({ data: { session: null }, error: { code: 'otp_expired' } });
    const state = await confirmEmailChangeCode({}, form({ side: 'new', code: '000000' }));
    expect(state.fieldErrors).toEqual({ code: c.errors.code });
    expect(state.values?.code).toBe('000000');
  });
});

describe('confirmEmailChangeLink', () => {
  it('confirms with the token and never signs this browser in', async () => {
    anon.verifyOtp.mockResolvedValueOnce({ data: { session: null }, error: null });
    expect(await confirmEmailChangeLink({}, form({ tokenHash: 'pkce_a' }))).toEqual({
      outcome: 'half',
    });
    anon.verifyOtp.mockResolvedValueOnce({ data: { session: {} }, error: null });
    expect(await confirmEmailChangeLink({}, form({ tokenHash: 'pkce_b' }))).toEqual({
      outcome: 'done',
    });
    expect(anon.verifyOtp).toHaveBeenLastCalledWith({ type: 'email_change', token_hash: 'pkce_b' });
    expect(anon.signOut).toHaveBeenCalledTimes(1);
  });

  it('fails without a token, with one that expired and with Cognito', async () => {
    expect(await confirmEmailChangeLink({}, form({}))).toEqual({ outcome: 'error' });
    anon.verifyOtp.mockResolvedValue({ data: { session: null }, error: { code: 'otp_expired' } });
    expect(await confirmEmailChangeLink({}, form({ tokenHash: 'x' }))).toEqual({
      outcome: 'error',
    });
    anon.verifyOtp.mockClear();
    vi.stubEnv('AUTH_BACKEND', 'cognito');
    expect(await confirmEmailChangeLink({}, form({ tokenHash: 'x' }))).toEqual({
      outcome: 'error',
    });
    expect(anon.verifyOtp).not.toHaveBeenCalled();
  });
});
