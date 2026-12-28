import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhoneLoginMover, findMovedLogin } from './phone-login.js';

/*
 * X7 over a user pool in memory: what each account signs in with after a
 * change, a collision, a failure halfway and a retry.
 */
const POOL = 'us-east-1_pool';
const ID = '0b4f3c2a-1d2e-4f50-8a9b-0c1d2e3f4a5b';
const OTHER_ID = '1b4f3c2a-1d2e-4f50-8a9b-0c1d2e3f4a5b';
const OLD = '528110000013@tel.transport.invalid';
const NEW = '528110000099@tel.transport.invalid';
const CONFIG = { url: 'https://p.supabase.co', anonKey: 'anon', serviceRoleKey: 'service' };

type Attributes = Record<string, string>;
const named = (name: string) => Object.assign(new Error(name), { name });

function world(supabaseUsers: { id: string; email: string }[] | null = null) {
  const users = new Map<string, Attributes>();
  const calls: string[] = [];
  const fail = new Map<string, { when: 'before' | 'after'; error: Error }>();
  const send = async (command: { constructor: { name: string }; input: unknown }) => {
    const operation = command.constructor.name.replace(/Command$/u, '');
    const input = command.input as {
      Username: string;
      Filter?: string;
      UserAttributes?: { Name: string; Value: string }[];
    };
    calls.push(operation);
    const plan = fail.get(operation);
    fail.delete(operation);
    if (plan?.when === 'before') throw plan.error;
    const list = (attributes: Attributes) =>
      Object.entries(attributes).map(([Name, Value]) => ({ Name, Value }));
    let answer: unknown = {};
    if (operation === 'AdminGetUser') {
      const found = [...users].find(([, a]) => a.email === input.Username);
      if (!found) throw named('UserNotFoundException');
      answer = { Username: found[0] };
    } else if (operation === 'ListUsers') {
      const id = /^preferred_username = "(.+)"$/u.exec(input.Filter ?? '')?.[1];
      answer = {
        Users: [...users]
          .filter(([, a]) => a.preferred_username === id)
          .map(([Username, a]) => ({ Username, Attributes: list(a) })),
      };
    } else if (operation === 'AdminUpdateUserAttributes') {
      const next = Object.fromEntries((input.UserAttributes ?? []).map((a) => [a.Name, a.Value]));
      const own = users.get(input.Username) ?? {};
      users.set(input.Username, { ...own, ...next });
    }
    if (plan) throw plan.error;
    return answer;
  };
  const add = (username: string, id: string, email: string, phone?: string, verified = 'true') => {
    users.set(username, {
      email,
      email_verified: 'true',
      'custom:app_user_id': id,
      ...(phone ? { phone_number: phone, phone_number_verified: verified } : {}),
    });
  };
  const fetchMock = vi.fn(
    async () => new Response(JSON.stringify({ users: supabaseUsers }), { status: 200 }),
  );
  const move = createPhoneLoginMover({
    client: { send } as never,
    fetch: fetchMock as unknown as typeof fetch,
    loadConfig: async () => (supabaseUsers ? CONFIG : null),
    timeoutMs: 200,
  });
  /** The next token of an account, with the attributes the pool has now. */
  const token = (username: string, userId = ID) =>
    move({ userPoolId: POOL, username, userId, attributes: users.get(username) ?? {} });
  return { users, calls, fail, add, token, send, fetchMock };
}

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  expect(JSON.stringify(logged.mock.calls)).not.toMatch(/5281100000|0b4f3c2a/u);
  vi.restoreAllMocks();
});

describe('the phone an operator signs in with', () => {
  it('follows the phone Cognito verified, in one update, and stays there', async () => {
    const w = world();
    w.add('sub-1', ID, OLD, '+528110000099');
    expect(await w.token('sub-1')).toEqual({ status: 'moved', email: NEW });
    expect(w.users.get('sub-1')).toMatchObject({
      email: NEW,
      email_verified: 'true',
      preferred_username: ID,
    });
    expect(w.calls.filter((c) => c === 'AdminUpdateUserAttributes')).toHaveLength(1);
    w.calls.length = 0;
    expect(await w.token('sub-1')).toEqual({ status: 'unchanged' });
    expect(w.calls).toEqual([]);
  });

  it('never touches a real email, an unproven phone or an account without one', async () => {
    const w = world();
    w.add('real', ID, 'ana@example.com', '+528110000099');
    w.add('typed', ID, OLD, '+528110000099', 'false');
    w.add('none', ID, OLD);
    w.add('same', ID, OLD, '+528110000013');
    for (const username of ['real', 'typed', 'none', 'same']) {
      expect(await w.token(username)).toEqual({ status: 'unchanged' });
    }
    expect(w.calls).toEqual([]);
  });

  it('refuses a phone another account signs in with, here or still in Supabase', async () => {
    const here = world();
    here.add('sub-1', ID, OLD, '+528110000099');
    here.add('sub-2', OTHER_ID, NEW);
    expect(await here.token('sub-1')).toEqual({ status: 'taken' });

    const there = world([{ id: OTHER_ID, email: NEW }]);
    there.add('sub-1', ID, OLD, '+528110000099');
    expect(await there.token('sub-1')).toEqual({ status: 'taken' });
    for (const w of [here, there]) {
      expect(w.users.get('sub-1')?.email).toBe(OLD);
      expect(w.calls).not.toContain('AdminUpdateUserAttributes');
    }
    // The last word is Cognito's, when two arrive at once.
    const race = world();
    race.add('sub-1', ID, OLD, '+528110000099');
    race.fail.set('AdminUpdateUserAttributes', {
      when: 'before',
      error: named('AliasExistsException'),
    });
    expect(await race.token('sub-1')).toEqual({ status: 'taken' });
  });

  it('takes a number whose Supabase account already left it, or its own', async () => {
    const left = world([{ id: OTHER_ID, email: NEW }]);
    left.add('sub-1', ID, OLD, '+528110000099');
    left.add('sub-2', OTHER_ID, '528110000077@tel.transport.invalid');
    left.users.set('sub-2', { ...left.users.get('sub-2'), preferred_username: OTHER_ID });
    expect((await left.token('sub-1')).status).toBe('moved');

    const own = world([{ id: ID, email: NEW }]);
    own.add('sub-1', ID, OLD, '+528110000099');
    expect((await own.token('sub-1')).status).toBe('moved');
  });

  it('finishes with a later token after any failure, with a number that works meanwhile', async () => {
    for (const [operation, when, meanwhile] of [
      ['AdminGetUser', 'before', OLD],
      ['AdminUpdateUserAttributes', 'before', OLD],
      ['AdminUpdateUserAttributes', 'after', NEW],
    ] as const) {
      const w = world();
      w.add('sub-1', ID, OLD, '+528110000099');
      w.fail.set(operation, { when, error: named('InternalErrorException') });
      expect(await w.token('sub-1')).toEqual({ status: 'pending' });
      expect(w.users.get('sub-1')?.email).toBe(meanwhile);
      await w.token('sub-1');
      expect(w.users.get('sub-1')?.email).toBe(NEW);
    }
  });

  it('changes nothing while Supabase cannot answer, and does not hold the token', async () => {
    const w = world([]);
    w.add('sub-1', ID, OLD, '+528110000099');
    w.fetchMock.mockResolvedValueOnce(new Response('{}', { status: 500 }));
    expect(await w.token('sub-1')).toEqual({ status: 'pending' });
    w.fetchMock.mockReturnValueOnce(new Promise(() => undefined));
    expect(await w.token('sub-1')).toEqual({ status: 'pending' });
    expect(w.users.get('sub-1')?.email).toBe(OLD);
    expect((await w.token('sub-1')).status).toBe('moved');
  });
});

describe('findMovedLogin', () => {
  const signal = AbortSignal.timeout(1000);

  it('finds the account by its platform id, checked on the immutable attribute', async () => {
    const w = world();
    w.add('sub-1', ID, NEW);
    expect(await findMovedLogin(w as never, POOL, ID, signal)).toBeNull();
    w.users.set('sub-1', { ...w.users.get('sub-1'), preferred_username: ID });
    expect(await findMovedLogin(w as never, POOL, ID.toUpperCase(), signal)).toBe('sub-1');
    w.users.set('sub-1', { email: NEW, preferred_username: ID });
    expect(await findMovedLogin(w as never, POOL, ID, signal)).toBeNull();
  });

  it('puts nothing but a uuid in the filter', async () => {
    const w = world();
    await expect(findMovedLogin(w as never, POOL, 'x" or "', signal)).rejects.toThrow();
    expect(w.calls).toEqual([]);
  });
});
