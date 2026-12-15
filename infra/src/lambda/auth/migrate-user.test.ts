import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  attributesOf,
  createMigrateUserHandler,
  loginOf,
  parseSupabaseSecret,
  type MigrateUserEvent,
} from './migrate-user.js';

const ID = '0b4f3c2a-1d2e-4f50-8a9b-0c1d2e3f4a5b';
const CONFIG = { url: 'https://project.supabase.co/', anonKey: 'anon-key' };
const NOW = '2026-12-01T00:00:00Z';

function event(
  userName: string,
  password?: string,
  triggerSource = 'UserMigration_Authentication',
) {
  return {
    triggerSource,
    userPoolId: 'us-east-1_pool',
    userName,
    request: { password },
    response: {},
  } satisfies MigrateUserEvent as MigrateUserEvent;
}

function supabase(status: number, body: unknown) {
  return vi.fn(async (url: string | URL | Request) => {
    if (String(url).includes('/logout')) return new Response(null, { status: 204 });
    return new Response(JSON.stringify(body), { status });
  });
}

const session = (user: Record<string, unknown>) => ({ access_token: 'supabase-token', user });

const neverMoved = async () => false;

function handlerWith(
  fetchMock: ReturnType<typeof supabase>,
  config = CONFIG,
  hasMovedLogin: (pool: string, id: string) => Promise<boolean> = neverMoved,
) {
  return createMigrateUserHandler({
    fetch: fetchMock as unknown as typeof fetch,
    loadConfig: async () => config,
    hasMovedLogin,
  });
}

afterEach(() => vi.restoreAllMocks());

describe('migrate user', () => {
  it('moves an account with its Supabase uuid after checking the password', async () => {
    const fetchMock = supabase(
      200,
      session({ id: ID, email: 'ana@example.com', email_confirmed_at: NOW }),
    );
    const result = await handlerWith(fetchMock)(event('Ana@Example.com', 'secreta123'));

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://project.supabase.co/auth/v1/token?grant_type=password');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ apikey: 'anon-key' });
    expect(JSON.parse(String(init.body))).toEqual({
      email: 'ana@example.com',
      password: 'secreta123',
    });

    expect(result.response).toEqual({
      userAttributes: {
        'custom:app_user_id': ID,
        email: 'ana@example.com',
        email_verified: 'true',
      },
      finalUserStatus: 'CONFIRMED',
      messageAction: 'SUPPRESS',
      forceAliasCreation: false,
    });
    // The Supabase session the check opened is closed.
    const logout = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(logout[0]).toBe('https://project.supabase.co/auth/v1/logout?scope=local');
    expect(logout[1].headers).toMatchObject({ authorization: 'Bearer supabase-token' });
  });

  it('signs in by phone and keeps a confirmed phone of an email account', async () => {
    const byPhone = await handlerWith(
      supabase(200, session({ id: ID, phone: '5218112345678', phone_confirmed_at: NOW })),
    )(event('+5218112345678', 'secreta123'));
    expect(byPhone.response.userAttributes).toEqual({
      'custom:app_user_id': ID,
      phone_number: '+5218112345678',
      phone_number_verified: 'true',
    });

    const withPhone = await handlerWith(
      supabase(
        200,
        session({
          id: ID,
          email: 'ana@example.com',
          email_confirmed_at: NOW,
          phone: '5218112345678',
          phone_confirmed_at: NOW,
        }),
      ),
    )(event('ana@example.com', 'secreta123'));
    expect(withPhone.response.userAttributes?.phone_number).toBe('+5218112345678');
  });

  it('refuses a wrong password without saying why', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const handler = handlerWith(supabase(400, { error_code: 'invalid_credentials' }));
    await expect(handler(event('ana@example.com', 'wrong-pass1'))).rejects.toThrow(
      'Bad credentials',
    );
    // The password never reaches the logs.
    expect(JSON.stringify(warn.mock.calls)).not.toContain('wrong-pass1');
  });

  it('refuses when Supabase does not answer in time', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fetchMock = vi.fn(async () => {
      throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    });
    await expect(
      handlerWith(fetchMock as never)(event('ana@example.com', 'secreta123')),
    ).rejects.toThrow('Bad credentials');
  });

  it('refuses accounts with a verified second factor (admin and Logística)', async () => {
    const handler = handlerWith(
      supabase(
        200,
        session({
          id: ID,
          email: 'admin@example.com',
          email_confirmed_at: NOW,
          factors: [{ factor_type: 'totp', status: 'verified' }],
        }),
      ),
    );
    await expect(handler(event('admin@example.com', 'secreta123'))).rejects.toThrow(
      /second factor/u,
    );
  });

  it('moves accounts with an unverified factor (an abandoned enrollment)', async () => {
    const result = await handlerWith(
      supabase(
        200,
        session({
          id: ID,
          email: 'ana@example.com',
          email_confirmed_at: NOW,
          factors: [{ factor_type: 'totp', status: 'unverified' }],
        }),
      ),
    )(event('ana@example.com', 'secreta123'));
    expect(result.response.finalUserStatus).toBe('CONFIRMED');
  });

  it('refuses a recovery without the service role key, empty passwords and odd usernames', async () => {
    const fetchMock = supabase(200, session({ id: ID }));
    const handler = handlerWith(fetchMock);
    await expect(
      handler(event('ana@example.com', undefined, 'UserMigration_ForgotPassword')),
    ).rejects.toThrow();
    await expect(handler(event('ana@example.com', ''))).rejects.toThrow();
    await expect(handler(event('not an email', 'secreta123'))).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses everyone while the secret has no values', async () => {
    const fetchMock = supabase(200, session({ id: ID }));
    const handler = createMigrateUserHandler({
      fetch: fetchMock as unknown as typeof fetch,
      loadConfig: async () => null,
      hasMovedLogin: neverMoved,
    });
    await expect(handler(event('ana@example.com', 'secreta123'))).rejects.toThrow(
      /not configured/u,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses an answer for another account or without a valid id', async () => {
    await expect(
      handlerWith(
        supabase(200, session({ id: ID, email: 'otra@example.com', email_confirmed_at: NOW })),
      )(event('ana@example.com', 'secreta123')),
    ).rejects.toThrow(/another account/u);
    await expect(
      handlerWith(supabase(200, session({ id: 'x', email: 'ana@example.com' })))(
        event('ana@example.com', 'secreta123'),
      ),
    ).rejects.toThrow(/valid id/u);
    await expect(
      handlerWith(supabase(200, {}))(event('ana@example.com', 'secreta123')),
    ).rejects.toThrow('Bad credentials');
  });

  it('never brings back the old number of an operator who changed it here (X7)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const email = '528110000013@tel.transport.invalid';
    const answer = () => supabase(200, session({ id: ID, email, email_confirmed_at: NOW }));
    const moved = vi.fn(async () => true);
    const old = event(email, 'camion2026');
    await expect(handlerWith(answer(), CONFIG, moved)(old)).rejects.toThrow('Bad credentials');
    expect(moved).toHaveBeenCalledWith('us-east-1_pool', ID);
    // In doubt, no account either.
    const down = async () => Promise.reject(new Error('timeout'));
    await expect(handlerWith(answer(), CONFIG, down)(old)).rejects.toThrow('Bad credentials');
    // One who did not change it moves as always; a real email is not asked about.
    expect((await handlerWith(answer())(old)).response.userAttributes?.email).toBe(email);
    const real = vi.fn(async () => true);
    await handlerWith(
      supabase(200, session({ id: ID, email: 'ana@example.com', email_confirmed_at: NOW })),
      CONFIG,
      real,
    )(event('ana@example.com', 'secreta123'));
    expect(real).not.toHaveBeenCalled();
  });

  it('does not take as proven a phone that Supabase did not make the sign-in (X7)', () => {
    const email = '528110000013@tel.transport.invalid';
    const user = { id: ID, email, email_confirmed_at: NOW, phone_confirmed_at: NOW };
    const base = { 'custom:app_user_id': ID, email, email_verified: 'true' };
    expect(attributesOf({ email }, { ...user, phone: '528110000099' })).toEqual(base);
    expect(attributesOf({ email }, { ...user, phone: '528110000013' })).toEqual({
      ...base,
      phone_number: '+528110000013',
      phone_number_verified: 'true',
    });
  });

  it('keeps a password that predates the current policy', async () => {
    const weak = await handlerWith(
      supabase(200, session({ id: ID, email: 'ana@example.com', email_confirmed_at: NOW })),
    )(event('ana@example.com', 'corta'));
    expect(weak.response.finalUserStatus).toBe('CONFIRMED');
  });
});

describe('migrate user at password recovery (AWS12)', () => {
  const FULL = { ...CONFIG, serviceRoleKey: 'service-key' };
  const lookup = (users: unknown[], status = 200) =>
    vi.fn(async () => new Response(JSON.stringify({ users }), { status }));
  const recovery = (
    fetchMock: ReturnType<typeof lookup>,
    userName = 'Ana@Example.com',
    hasMovedLogin: (pool: string, id: string) => Promise<boolean> = neverMoved,
  ) =>
    createMigrateUserHandler({
      fetch: fetchMock as unknown as typeof fetch,
      loadConfig: async () => FULL,
      hasMovedLogin,
    })(event(userName, undefined, 'UserMigration_ForgotPassword'));

  it('nor brings back the old number of an operator at recovery (X7)', async () => {
    const email = '528110000013@tel.transport.invalid';
    const fetchMock = lookup([{ id: ID, email, email_confirmed_at: NOW }]);
    await expect(recovery(fetchMock, email, async () => true)).rejects.toThrow();
  });

  it('moves an account found with the admin API, with its confirmed email', async () => {
    const fetchMock = lookup([
      // The filter is a substring match: only the exact address counts.
      { id: '11111111-1111-4111-8111-111111111111', email: 'xana@example.com' },
      { id: ID, email: 'ana@example.com', email_confirmed_at: NOW, factors: [] },
    ]);
    const result = await recovery(fetchMock);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      'https://project.supabase.co/auth/v1/admin/users?filter=ana%40example.com&page=1&per_page=100',
    );
    expect(init.headers).toMatchObject({
      apikey: 'service-key',
      authorization: 'Bearer service-key',
    });
    expect(result.response).toEqual({
      userAttributes: {
        'custom:app_user_id': ID,
        email: 'ana@example.com',
        email_verified: 'true',
      },
      messageAction: 'SUPPRESS',
      forceAliasCreation: false,
    });
    // Cognito sets the password with the code: no final status here.
    expect(result.response.finalUserStatus).toBeUndefined();
  });

  it('refuses an unknown account, an unconfirmed email, the staff and Supabase errors', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(recovery(lookup([]))).rejects.toThrow('Unknown account');
    await expect(
      recovery(lookup([{ id: ID, email: 'ana@example.com', email_confirmed_at: null }])),
    ).rejects.toThrow('Unknown account');
    await expect(
      recovery(
        lookup([
          {
            id: ID,
            email: 'ana@example.com',
            email_confirmed_at: NOW,
            factors: [{ status: 'verified' }],
          },
        ]),
      ),
    ).rejects.toThrow(/second factor/u);
    await expect(recovery(lookup([], 500))).rejects.toThrow('Unknown account');
    await expect(recovery(lookup([]), '+5218112345678')).rejects.toThrow('Unknown account');
  });
});

describe('helpers', () => {
  it('reads the sign-in field', () => {
    expect(loginOf(' Ana@Example.com ')).toEqual({ email: 'ana@example.com' });
    expect(loginOf('+5218112345678')).toEqual({ phone: '+5218112345678' });
    expect(loginOf('8112345678')).toBeNull();
  });

  it('does not copy an unconfirmed phone of an email account', () => {
    expect(
      attributesOf(
        { email: 'ana@example.com' },
        { id: ID, email: 'ana@example.com', phone: '5218112345678', phone_confirmed_at: null },
      ),
    ).toEqual({ 'custom:app_user_id': ID, email: 'ana@example.com', email_verified: 'true' });
  });

  it('accepts only a complete HTTPS secret', () => {
    expect(parseSupabaseSecret(JSON.stringify(CONFIG))).toEqual(CONFIG);
    expect(parseSupabaseSecret(JSON.stringify({ ...CONFIG, serviceRoleKey: 's' }))).toEqual({
      ...CONFIG,
      serviceRoleKey: 's',
    });
    expect(parseSupabaseSecret(JSON.stringify({ ...CONFIG, serviceRoleKey: '' }))).toEqual(CONFIG);
    expect(parseSupabaseSecret(undefined)).toBeNull();
    expect(parseSupabaseSecret('not json')).toBeNull();
    expect(parseSupabaseSecret(JSON.stringify({ url: '', anonKey: '', unused: 'x' }))).toBeNull();
    expect(
      parseSupabaseSecret(JSON.stringify({ url: 'http://project.supabase.co', anonKey: 'k' })),
    ).toBeNull();
  });
});
