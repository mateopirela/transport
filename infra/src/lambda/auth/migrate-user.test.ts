import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  attributesOf,
  createMigrateUserHandler,
  loginOf,
  meetsPasswordPolicy,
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

function handlerWith(fetchMock: ReturnType<typeof supabase>, config = CONFIG) {
  return createMigrateUserHandler({
    fetch: fetchMock as unknown as typeof fetch,
    loadConfig: async () => config,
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

  it('refuses the forgot-password flow, empty passwords and odd usernames', async () => {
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

  it('asks for a new password when the old one is weak and a code can reach the person', async () => {
    const reachable = await handlerWith(
      supabase(200, session({ id: ID, email: 'ana@example.com', email_confirmed_at: NOW })),
    )(event('ana@example.com', 'corta'));
    expect(reachable.response.finalUserStatus).toBe('RESET_REQUIRED');

    // An operator with only the synthetic email: no code could reach them.
    const operator = await handlerWith(
      supabase(
        200,
        session({ id: ID, email: '5218112345678@tel.transport.invalid', email_confirmed_at: NOW }),
      ),
    )(event('5218112345678@tel.transport.invalid', 'corta'));
    expect(operator.response.finalUserStatus).toBe('CONFIRMED');
  });
});

describe('helpers', () => {
  it('applies the platform password policy', () => {
    expect(meetsPasswordPolicy('secreta123')).toBe(true);
    expect(meetsPasswordPolicy('contraseña1')).toBe(true);
    expect(meetsPasswordPolicy('12345678')).toBe(false);
    expect(meetsPasswordPolicy('abcdefgh')).toBe(false);
    expect(meetsPasswordPolicy('abc1')).toBe(false);
    expect(meetsPasswordPolicy(`a1${'x'.repeat(71)}`)).toBe(false);
  });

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
    expect(parseSupabaseSecret(undefined)).toBeNull();
    expect(parseSupabaseSecret('not json')).toBeNull();
    expect(parseSupabaseSecret(JSON.stringify({ url: '', anonKey: '', unused: 'x' }))).toBeNull();
    expect(
      parseSupabaseSecret(JSON.stringify({ url: 'http://project.supabase.co', anonKey: 'k' })),
    ).toBeNull();
  });
});
