import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ACCOUNT_IN_SUPABASE,
  createPreSignUpHandler,
  SIGN_UP_UNAVAILABLE,
  type PreSignUpEvent,
} from './pre-sign-up.js';
import {
  INVITED_OPERATOR_FLOW,
  INVITED_OPERATOR_METADATA_KEY,
} from '../../../functions/edge/invited-operator.ts';
import type { SupabaseAuthConfig } from './supabase.js';

const CONFIG: SupabaseAuthConfig = {
  url: 'https://project.supabase.co',
  anonKey: 'anon-key',
  serviceRoleKey: 'service-key',
};

function event(email: string, triggerSource = 'PreSignUp_SignUp'): PreSignUpEvent {
  return {
    triggerSource,
    userPoolId: 'us-east-1_pool',
    userName: email,
    request: { userAttributes: { email } },
    response: { autoConfirmUser: false, autoVerifyEmail: false, autoVerifyPhone: false },
  };
}

const users = (list: unknown[], status = 200) =>
  vi.fn(async () => new Response(JSON.stringify({ users: list }), { status }));

function handlerWith(
  fetchMock: ReturnType<typeof users>,
  loadConfig: () => Promise<SupabaseAuthConfig | null> = async () => CONFIG,
  hasMovedLogin: (pool: string, id: string) => Promise<boolean> = async () => false,
) {
  return createPreSignUpHandler({
    fetch: fetchMock as unknown as typeof fetch,
    loadConfig,
    hasMovedLogin,
  });
}

afterEach(() => vi.restoreAllMocks());

describe('pre sign-up', () => {
  it('lets a new email sign up, without confirming anything', async () => {
    const fetchMock = users([{ id: 'x', email: 'otra.ana@example.com' }]);
    const result = await handlerWith(fetchMock)(event('Ana@Example.com'));
    expect(result.response).toEqual({
      autoConfirmUser: false,
      autoVerifyEmail: false,
      autoVerifyPhone: false,
    });
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toContain('filter=ana%40example.com');
  });

  it('refuses an email that still lives in Supabase', async () => {
    const fetchMock = users([{ id: 'x', email: 'ana@example.com' }]);
    await expect(handlerWith(fetchMock)(event('ana@example.com'))).rejects.toThrow(
      ACCOUNT_IN_SUPABASE,
    );
  });

  it('fails closed when Supabase cannot answer or the key is missing', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(handlerWith(users([], 500))(event('ana@example.com'))).rejects.toThrow(
      SIGN_UP_UNAVAILABLE,
    );
    const offline = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    await expect(
      createPreSignUpHandler({
        fetch: offline as unknown as typeof fetch,
        loadConfig: async () => CONFIG,
        hasMovedLogin: async () => false,
      })(event('ana@example.com')),
    ).rejects.toThrow(SIGN_UP_UNAVAILABLE);
    const noKey = users([]);
    await expect(
      handlerWith(noKey, async () => ({ url: CONFIG.url, anonKey: 'a' }))(event('ana@example.com')),
    ).rejects.toThrow(SIGN_UP_UNAVAILABLE);
    expect(noKey).not.toHaveBeenCalled();
    await expect(
      handlerWith(users([]), async () => {
        throw new Error('AccessDenied');
      })(event('ana@example.com')),
    ).rejects.toThrow(SIGN_UP_UNAVAILABLE);
  });

  it('lets everyone sign up while the secret has no values (no Supabase to look at)', async () => {
    const fetchMock = users([{ email: 'ana@example.com' }]);
    await expect(
      handlerWith(fetchMock, async () => null)(event('ana@example.com')),
    ).resolves.toBeDefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not check accounts an administrator creates', async () => {
    const fetchMock = users([{ email: 'ana@example.com' }]);
    await expect(
      handlerWith(fetchMock)(event('ana@example.com', 'PreSignUp_AdminCreateUser')),
    ).resolves.toBeDefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('checks the operators that redeem-invitation creates (AWS22)', async () => {
    const operator = event('528110000013@tel.transport.invalid', 'PreSignUp_AdminCreateUser');
    operator.request.clientMetadata = { [INVITED_OPERATOR_METADATA_KEY]: INVITED_OPERATOR_FLOW };
    await expect(
      handlerWith(users([{ email: '528110000013@tel.transport.invalid' }]))(operator),
    ).rejects.toThrow(ACCOUNT_IN_SUPABASE);
    await expect(handlerWith(users([]))(operator)).resolves.toBeDefined();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(handlerWith(users([], 500))(operator)).rejects.toThrow(SIGN_UP_UNAVAILABLE);
  });

  it('gives an invited operator a number whose Supabase account left it (X7)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const email = '528110000013@tel.transport.invalid';
    const operator = event(email, 'PreSignUp_AdminCreateUser');
    operator.request.clientMetadata = { [INVITED_OPERATOR_METADATA_KEY]: INVITED_OPERATOR_FLOW };
    const moved = vi.fn(async () => true);
    const config = async () => CONFIG;
    await expect(
      handlerWith(users([{ id: 'x', email }]), config, moved)(operator),
    ).resolves.toBeDefined();
    expect(moved).toHaveBeenCalledWith('us-east-1_pool', 'x');
    await expect(
      handlerWith(users([{ id: 'x', email }]), config, async () => Promise.reject(new Error('x')))(
        operator,
      ),
    ).rejects.toThrow(SIGN_UP_UNAVAILABLE);
    // Only for the operators of redeem-invitation.
    await expect(
      handlerWith(
        users([{ id: 'x', email: 'ana@example.com' }]),
        config,
        moved,
      )(event('ana@example.com')),
    ).rejects.toThrow(ACCOUNT_IN_SUPABASE);
  });

  it('lets nobody sign up with the synthetic email of a phone (AWS22)', async () => {
    for (const email of [
      '528110000013@tel.transport.invalid',
      '528110000013@TEL.transport.INVALID',
    ]) {
      const signUp = event(email);
      // A public client can send the metadata, but not the trigger source.
      signUp.request.clientMetadata = { [INVITED_OPERATOR_METADATA_KEY]: INVITED_OPERATOR_FLOW };
      await expect(handlerWith(users([]), async () => null)(signUp)).rejects.toThrow(
        SIGN_UP_UNAVAILABLE,
      );
    }
  });

  it('nor as a username with another email attribute (AWS22)', async () => {
    const signUp = { ...event('ana@example.com'), userName: '528110000013@tel.transport.invalid' };
    await expect(handlerWith(users([]))(signUp)).rejects.toThrow(SIGN_UP_UNAVAILABLE);
  });

  it('never logs the email', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(handlerWith(users([], 503))(event('ana@example.com'))).rejects.toThrow();
    expect(JSON.stringify(warn.mock.calls)).not.toContain('ana@example.com');
  });
});
