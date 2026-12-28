// deno test supabase/functions — redeem-invitation with the accounts in
// Cognito (AWS22): a pool and a Postgres in memory that keep state, so each
// test reads what is left in both after a failure. The SQL itself is tested
// in infra/postgres/tests/cognito-invitations.test.sql.
import assert from 'node:assert/strict';
import { createLogger } from '../../../packages/shared/src/observability/logger.ts';
import {
  AccountError,
  LEFTOVER_AGE_MS,
  type InvitedAccount,
  type InvitedAccounts,
} from './cognito-redeem.ts';
import { handleRedeem, type Dependencies } from './handler.ts';

const TOKEN = 'b'.repeat(43);
const PASSWORD = 'camion2026';
const EMAIL = '528110000013@tel.transport.invalid';
const operatorBody = {
  token: TOKEN,
  fullName: 'Iván Garza',
  phone: '81 1000 0013',
  password: PASSWORD,
  email: 'ivan@example.mx',
  termsVersion: '2026-11-10',
};
const PROFILE_ID = 'a2000000-0000-4000-8000-000000000002';

interface PoolUser extends InvitedAccount {
  email: string;
  password: string | null;
  signedOut: number;
  /** Its sign-in changed to another phone (X7). */
  moved?: boolean;
}

type Step = keyof InvitedAccounts | string;

class World {
  pool = new Map<string, PoolUser>();
  /** auth.users: id -> email. */
  rows = new Map<string, string>();
  phones = new Set<string>();
  links = new Map<string, 'operator' | 'operator_access_reset' | 'used'>([[TOKEN, 'operator']]);
  tickets = new Map<string, string>();
  supabase = new Set<string>();
  lines: string[] = [];
  calls: { step: Step; args: unknown }[] = [];
  /** A failure before (the call does nothing) or after it (its answer is lost). */
  fail = new Map<Step, { when: 'before' | 'after'; times: number; error?: Error }>();
  private nextUsername = 1;

  private async run<T>(step: Step, args: unknown, action: () => T): Promise<T> {
    this.calls.push({ step, args });
    await Promise.resolve();
    const plan = this.fail.get(step);
    const failing = plan && plan.times > 0 ? plan : undefined;
    if (failing) failing.times -= 1;
    const error = failing?.error ?? new AccountError('unavailable', `${step} timed out`);
    if (failing?.when === 'before') throw error;
    const result = action();
    if (failing) throw error;
    return result;
  }

  addUser(email: string, userId: string, createdAt = Date.now(), password: string | null = 'old') {
    const username = `sub-${this.nextUsername++}`;
    this.pool.set(username, { username, email, userId, createdAt, password, signedOut: 0 });
    return username;
  }

  byEmail = (email: string) => [...this.pool.values()].find((user) => user.email === email);

  accounts: InvitedAccounts = {
    find: (email) => this.run('find', email, () => this.byEmail(email) ?? null),
    findMoved: (userId) =>
      this.run(
        'findMoved',
        userId,
        () =>
          [...this.pool.values()].find((user) => user.moved && user.userId === userId)?.username ??
          null,
      ),
    create: (input) =>
      this.run('create', input, () => {
        if (input.checkSupabase && this.supabase.has(input.email)) {
          throw new AccountError('in_supabase', 'create');
        }
        if (this.byEmail(input.email)) throw new AccountError('exists', 'create');
        return this.addUser(input.email, input.userId, Date.now(), null);
      }),
    setPassword: (username, password) =>
      this.run('setPassword', username, () => {
        const user = this.pool.get(username);
        if (!user) throw new AccountError('unavailable', 'no user');
        user.password = password;
      }),
    signOutEverywhere: (username) =>
      this.run('signOutEverywhere', username, () => {
        const user = this.pool.get(username);
        if (user) user.signedOut += 1;
      }),
    remove: (username) =>
      this.run('remove', username, () => {
        this.pool.delete(username);
      }),
  };

  private rpc(fn: string, args: Record<string, string | null>): unknown {
    const invalid = new Error('22023 invalid or expired invitation');
    const id = String(args.p_user_id);
    const link = this.links.get(String(args.p_token));
    switch (fn) {
      case 'consume_service_rate_limit':
        return 0;
      case 'invitation_preview':
        if (!link || link === 'used') throw invalid;
        return [{ kind: link }];
      case 'operator_phone_taken_service':
        return (
          this.phones.has(String(args.p_phone)) ||
          [...this.rows.values()].includes(`${String(args.p_phone).slice(1)}@tel.transport.invalid`)
        );
      case 'issue_operator_provisioning_ticket_service':
        this.tickets.set(String(args.p_email), String(args.p_nonce));
        return null;
      case 'redeem_operator_invitation_cognito_service': {
        const email = `${String(args.p_phone).slice(1)}@tel.transport.invalid`;
        if ([...this.rows.values()].includes(email)) throw new Error('23505 phone taken');
        if (this.tickets.get(email) !== args.p_nonce) throw new Error('42501 only by invitation');
        if (link !== 'operator') throw invalid;
        this.tickets.delete(email);
        this.rows.set(id, email);
        this.links.set(String(args.p_token), 'used');
        return null;
      }
      case 'cancel_cognito_operator_service': {
        const email = String(args.p_email);
        if (this.tickets.get(email) === args.p_nonce) this.tickets.delete(email);
        return !this.rows.has(id);
      }
      case 'redeem_operator_invitation_service':
        if (link !== 'operator_access_reset') throw invalid;
        this.links.set(String(args.p_token), 'used');
        return [{ operator_id: 'op', profile_id: PROFILE_ID, kind: link }];
      case 'operator_login_email_service':
        return this.rows.get(id) ?? null;
      case 'reopen_access_reset_service':
        this.links.set(String(args.p_token), 'operator_access_reset');
        return true;
      default:
        throw new Error(`unexpected rpc ${fn}`);
    }
  }

  deps: Dependencies = {
    env: (name) =>
      ({ SUPABASE_URL: 'http://data.test', SUPABASE_SERVICE_ROLE_KEY: 'service-token' })[name],
    log: createLogger({ service: 'test', sink: (_level, line) => this.lines.push(line) }),
    invitedAccounts: this.accounts,
    fetch: async (url, init) => {
      assert.ok(!url.includes('/auth/v1/'), 'Supabase Auth is never called');
      const fn = url.split('/').at(-1) ?? '';
      const args = JSON.parse(String(init.body)) as Record<string, string | null>;
      try {
        const result = await this.run(fn, args, () => this.rpc(fn, args));
        return Response.json(result);
      } catch (error) {
        const [, code, message] = /^(\w{5}) (.*)$/u.exec((error as Error).message) ?? [];
        if (!code || error instanceof AccountError) throw error;
        return Response.json({ code, message }, { status: 400 });
      }
    },
  };

  redeem(body: unknown = operatorBody, deps = this.deps): Promise<Response> {
    return handleRedeem(
      new Request('http://functions.test/redeem-invitation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
      deps,
    );
  }

  /** Nothing half made: no account without its row, and the link still good. */
  assertUntouched() {
    assert.equal(this.pool.size, 0, 'no account left in Cognito');
    assert.equal(this.rows.size, 0, 'no account in Postgres');
    assert.equal(this.links.get(TOKEN), 'operator', 'the link is still good');
  }

  assertRedeemed() {
    assert.equal(this.pool.size, 1);
    const user = this.byEmail(EMAIL);
    assert.ok(user);
    assert.equal(user.password, PASSWORD);
    assert.deepEqual([...this.rows], [[user.userId, EMAIL]]);
    assert.equal(this.links.get(TOKEN), 'used');
  }
}

const answerOf = async (response: Response) => [
  response.status,
  ((await response.json()) as { error?: string }).error,
];

Deno.test('cognito: creates the account, links it and answers the sign-in email', async () => {
  const w = new World();
  const response = await w.redeem();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { kind: 'operator', email: EMAIL });
  w.assertRedeemed();
  const created = w.calls.find((c) => c.step === 'create')?.args as Record<string, unknown>;
  assert.equal(created.checkSupabase, true);
  const redeemed = w.calls.find((c) => c.step === 'redeem_operator_invitation_cognito_service');
  assert.deepEqual(redeemed?.args, {
    p_token: TOKEN,
    p_user_id: created.userId,
    p_nonce: (redeemed?.args as { p_nonce: string }).p_nonce,
    p_full_name: 'Iván Garza',
    p_phone: '+528110000013',
    p_email: 'ivan@example.mx',
    p_terms_version: '2026-11-10',
  });
  // The database is the last thing that changes.
  assert.equal(w.calls.at(-1)?.step, 'redeem_operator_invitation_cognito_service');
  const text = w.lines.join('\n');
  for (const secret of ['0000013', PASSWORD, 'ivan@example', 'Garza', TOKEN]) {
    assert.ok(!text.includes(secret), `log leaks ${secret}`);
  }
});

Deno.test(
  'cognito: without the user pool it is not configured, and nothing is called',
  async () => {
    const w = new World();
    w.deps.invitedAccounts = null;
    assert.deepEqual(await answerOf(await w.redeem()), [503, 'not_configured']);
    assert.equal(w.calls.length, 0);
  },
);

Deno.test('cognito: the rate limits and the preview come before any account', async () => {
  const w = new World();
  await w.redeem();
  assert.deepEqual(
    w.calls.slice(0, 3).map((c) => c.step),
    ['consume_service_rate_limit', 'consume_service_rate_limit', 'invitation_preview'],
  );
  const used = new World();
  used.links.set(TOKEN, 'used');
  assert.deepEqual(await answerOf(await used.redeem()), [404, 'invalid_invitation']);
  assert.ok(!used.calls.some((c) => c.step === 'create'));
});

Deno.test('cognito: a phone that already has an account is refused', async () => {
  const inPostgres = new World();
  inPostgres.rows.set(PROFILE_ID, EMAIL);
  assert.deepEqual(await answerOf(await inPostgres.redeem()), [409, 'phone_taken']);
  assert.ok(!inPostgres.calls.some((c) => c.step === 'create'));

  const confirmedBySomeone = new World();
  confirmedBySomeone.phones.add('+528110000013');
  assert.deepEqual(await answerOf(await confirmedBySomeone.redeem()), [409, 'phone_taken']);

  const onlyInSupabase = new World();
  onlyInSupabase.supabase.add(EMAIL);
  assert.deepEqual(await answerOf(await onlyInSupabase.redeem()), [409, 'phone_taken']);
  onlyInSupabase.assertUntouched();
});

Deno.test('cognito: a failure at any step leaves nothing behind and a retry works', async () => {
  const steps: [Step, 'before' | 'after'][] = [
    ['operator_phone_taken_service', 'before'],
    ['create', 'before'],
    ['setPassword', 'before'],
    ['setPassword', 'after'],
    ['issue_operator_provisioning_ticket_service', 'before'],
    ['issue_operator_provisioning_ticket_service', 'after'],
    ['redeem_operator_invitation_cognito_service', 'before'],
  ];
  for (const [step, when] of steps) {
    const w = new World();
    w.fail.set(step, { when, times: 1 });
    assert.deepEqual(await answerOf(await w.redeem()), [502, 'upstream_error'], `${step} ${when}`);
    w.assertUntouched();
    assert.equal((await w.redeem()).status, 200, `retry after ${step} ${when}`);
    w.assertRedeemed();
  }
});

Deno.test('cognito: lost answers of calls that worked still redeem', async () => {
  for (const step of ['create', 'redeem_operator_invitation_cognito_service']) {
    const w = new World();
    w.fail.set(step, { when: 'after', times: 1 });
    assert.equal((await w.redeem()).status, 200, step);
    w.assertRedeemed();
  }
});

Deno.test('cognito: an unknown outcome keeps the account, and a later retry recovers', async () => {
  const w = new World();
  w.fail.set('redeem_operator_invitation_cognito_service', { when: 'before', times: 1 });
  w.fail.set('cancel_cognito_operator_service', { when: 'before', times: 1 });
  assert.deepEqual(await answerOf(await w.redeem()), [502, 'upstream_error']);
  assert.equal(w.pool.size, 1);

  // Right away the first attempt could still be running: nothing is removed.
  assert.deepEqual(await answerOf(await w.redeem()), [409, 'redeem_in_progress']);
  assert.equal(w.pool.size, 1);

  const leftover = w.byEmail(EMAIL);
  if (leftover) leftover.createdAt = Date.now() - LEFTOVER_AGE_MS - 1;
  assert.equal((await w.redeem()).status, 200);
  w.assertRedeemed();
  assert.notEqual(w.byEmail(EMAIL)?.username, leftover?.username);
});

Deno.test('cognito: a slow retry never cancels the one that replaced the leftover', async () => {
  // Both retries read the same leftover; the second cancels it only after the
  // first removed it, created its own account and issued its ticket.
  const w = new World();
  w.addUser(EMAIL, PROFILE_ID, 0);
  const gate = () => {
    let open = () => {};
    const passed = new Promise<void>((resolve) => (open = resolve));
    return { open, passed };
  };
  const slowAtCancel = gate();
  const ticketIssued = gate();
  const slowDone = gate();
  const { fetch } = w.deps;
  const slow: Dependencies = {
    ...w.deps,
    fetch: async (url, init) => {
      if (url.endsWith('cancel_cognito_operator_service')) {
        slowAtCancel.open();
        await ticketIssued.passed;
      }
      return fetch(url, init);
    },
  };
  w.deps.fetch = async (url, init) => {
    if (url.endsWith('redeem_operator_invitation_cognito_service')) {
      ticketIssued.open();
      await slowDone.passed;
    }
    return fetch(url, init);
  };
  const slowAnswer = w.redeem(operatorBody, slow).then((response) => {
    slowDone.open();
    return response;
  });
  await slowAtCancel.passed;
  const fastAnswer = await w.redeem();
  assert.deepEqual(await answerOf(await slowAnswer), [409, 'redeem_in_progress']);
  assert.equal(fastAnswer.status, 200);
  w.assertRedeemed();
});

Deno.test('cognito: an old account that Postgres knows is never removed', async () => {
  const w = new World();
  const username = w.addUser(EMAIL, PROFILE_ID, 0);
  // Linked between the first check and create(): taken, not a leftover.
  let checks = 0;
  const { fetch } = w.deps;
  w.deps.fetch = (url, init) => {
    if (url.endsWith('operator_phone_taken_service') && ++checks === 1) {
      w.rows.set(PROFILE_ID, EMAIL);
      return Promise.resolve(Response.json(false));
    }
    return fetch(url, init);
  };
  assert.deepEqual(await answerOf(await w.redeem()), [409, 'phone_taken']);
  assert.ok(w.pool.has(username));
});

Deno.test('cognito: two simultaneous redemptions of one link give one account', async () => {
  // The same phone (a double tap) and two phones with the same link.
  for (const phone of ['81 1000 0013', '81 1000 0099']) {
    const w = new World();
    const answers = await Promise.all([w.redeem(), w.redeem({ ...operatorBody, phone })]);
    assert.deepEqual(
      answers.map((r) => r.status === 200).sort(),
      [false, true],
      `one wins (${phone})`,
    );
    assert.equal(w.pool.size, 1);
    assert.equal(w.rows.size, 1);
    assert.deepEqual([...w.rows.keys()], [[...w.pool.values()][0]?.userId]);
    assert.equal(w.links.get(TOKEN), 'used');
  }
});

Deno.test('cognito: a password Cognito does not take is said so, before any change', async () => {
  const spaces = new World();
  assert.deepEqual(
    await answerOf(await spaces.redeem({ ...operatorBody, password: 'mi camion 26' })),
    [400, 'password_rejected'],
  );
  spaces.assertUntouched();
  assert.ok(!spaces.calls.some((c) => c.step === 'create'));

  const refused = new World();
  refused.fail.set('setPassword', {
    when: 'before',
    times: 1,
    error: new AccountError('password_rejected', 'setPassword'),
  });
  assert.deepEqual(await answerOf(await refused.redeem()), [400, 'password_rejected']);
  refused.assertUntouched();
});

// Access reset ---------------------------------------------------------------

const resetBody = { token: TOKEN, password: 'nueva2026' };

function resetWorld(inCognito = true) {
  const w = new World();
  w.links.set(TOKEN, 'operator_access_reset');
  w.rows.set(PROFILE_ID, EMAIL);
  if (inCognito) w.addUser(EMAIL, PROFILE_ID, 0);
  return w;
}

Deno.test('cognito reset: changes the password and ends the sessions', async () => {
  const w = resetWorld();
  const response = await w.redeem(resetBody);
  assert.deepEqual(await response.json(), { kind: 'operator_access_reset', sessionsRevoked: true });
  assert.equal(w.byEmail(EMAIL)?.password, 'nueva2026');
  assert.equal(w.byEmail(EMAIL)?.signedOut, 1);
  assert.equal(w.links.get(TOKEN), 'used');
  assert.deepEqual(await answerOf(await w.redeem(resetBody)), [404, 'invalid_invitation']);
});

Deno.test('cognito reset: an operator still only in Supabase moves with the same id', async () => {
  const w = resetWorld(false);
  w.supabase.add(EMAIL);
  assert.equal((await w.redeem(resetBody)).status, 200);
  assert.equal(w.byEmail(EMAIL)?.userId, PROFILE_ID);
  assert.equal(w.byEmail(EMAIL)?.password, 'nueva2026');
});

Deno.test('cognito reset: finds an operator whose phone Postgres does not know yet', async () => {
  // X7: Cognito already has the new number; Postgres learns it with the next token.
  const w = resetWorld();
  const user = w.byEmail(EMAIL);
  assert.ok(user);
  user.email = '528110000099@tel.transport.invalid';
  user.moved = true;
  assert.equal((await w.redeem(resetBody)).status, 200);
  assert.equal(w.pool.size, 1);
  assert.equal(user.password, 'nueva2026');
  assert.equal(user.signedOut, 1);
});

Deno.test('cognito reset: a failure gives the link back and never loses the account', async () => {
  for (const step of ['operator_login_email_service', 'findMoved', 'setPassword']) {
    const w = resetWorld();
    w.fail.set(step, { when: 'before', times: 1 });
    assert.deepEqual(await answerOf(await w.redeem(resetBody)), [502, 'upstream_error'], step);
    assert.equal(w.links.get(TOKEN), 'operator_access_reset');
    assert.equal(w.byEmail(EMAIL)?.password, 'old');
    assert.equal((await w.redeem(resetBody)).status, 200, `retry after ${step}`);
  }
  // create() without an answer, with the account already there: it is the
  // operator's own, so a later failure must not delete it.
  const doubt = resetWorld();
  doubt.fail.set('create', { when: 'before', times: 1 });
  doubt.fail.set('setPassword', { when: 'before', times: 1 });
  assert.equal((await doubt.redeem(resetBody)).status, 502);
  assert.equal(doubt.pool.size, 1);

  // An account made just now goes away: the old password keeps working.
  const moving = resetWorld(false);
  moving.fail.set('setPassword', { when: 'before', times: 1 });
  assert.equal((await moving.redeem(resetBody)).status, 502);
  assert.equal(moving.pool.size, 0);
  assert.equal(moving.links.get(TOKEN), 'operator_access_reset');
});

Deno.test('cognito reset: says so when the link cannot be given back', async () => {
  const w = resetWorld();
  w.fail.set('setPassword', { when: 'before', times: 1 });
  w.fail.set('reopen_access_reset_service', { when: 'before', times: 1 });
  assert.deepEqual(await answerOf(await w.redeem(resetBody)), [500, 'password_not_saved']);
});

Deno.test('cognito reset: never changes an account with another id', async () => {
  const w = resetWorld(false);
  const other = 'a2000000-0000-4000-8000-0000000000ff';
  w.addUser(EMAIL, other, 0);
  w.rows.set(other, 'otro@example.mx');
  assert.equal((await w.redeem(resetBody)).status, 409);
  assert.equal(w.byEmail(EMAIL)?.password, 'old');
  assert.equal(w.links.get(TOKEN), 'operator_access_reset');
});

Deno.test('cognito reset: open sessions are retried and then reported', async () => {
  const flaky = resetWorld();
  flaky.fail.set('signOutEverywhere', { when: 'before', times: 2 });
  assert.equal((await flaky.redeem(resetBody)).status, 200);
  const down = resetWorld();
  down.fail.set('signOutEverywhere', { when: 'before', times: 3 });
  assert.deepEqual(await answerOf(await down.redeem(resetBody)), [500, 'sessions_not_revoked']);
});
