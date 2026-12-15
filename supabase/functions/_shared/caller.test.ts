// deno test supabase/functions/_shared: who calls a function, on Supabase
// (Auth answers) and on AWS (the runtime's own check, AWS21).
import assert from 'node:assert/strict';

import { callerIdOf, type CallerDependencies } from './caller.ts';

const USER = 'a3400000-0000-4000-8000-000000000001';

function auth(answer: () => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch: CallerDependencies['fetch'] = (url, init) => {
    calls.push({ url, init });
    return Promise.resolve(answer());
  };
  return { calls, fetch };
}
const idOf = (deps: CallerDependencies) =>
  callerIdOf('https://supabase.test', 'anon', 'Bearer user-jwt', deps);

Deno.test('on Supabase, Auth says who the user is, with their own token', async () => {
  const { calls, fetch } = auth(() => Response.json({ id: USER }));
  assert.equal(await idOf({ fetch }), USER);
  assert.equal(calls[0]?.url, 'https://supabase.test/auth/v1/user');
  assert.deepEqual(calls[0]?.init.headers, { apikey: 'anon', Authorization: 'Bearer user-jwt' });
});

Deno.test('on Supabase, a refusal or an odd answer is nobody', async () => {
  for (const answer of [
    () => Response.json({ id: USER }, { status: 403 }),
    () => Response.json({ id: 'admin' }),
    () => Response.json(null),
    () => new Response('not json'),
  ]) {
    assert.equal(await idOf({ fetch: auth(answer).fetch }), null);
  }
});

Deno.test('on AWS only verifyCaller decides: Supabase Auth is never asked', async () => {
  for (const [answer, expected] of [
    [USER, USER],
    ['admin', null],
    [null, null],
  ] as const) {
    const { calls, fetch } = auth(() => Response.json({ id: USER }));
    const tokens: string[] = [];
    const verifyCaller = (token: string) => {
      tokens.push(token);
      return Promise.resolve(answer);
    };
    assert.equal(await idOf({ fetch, verifyCaller }), expected);
    assert.deepEqual(tokens, ['user-jwt']);
    assert.equal(calls.length, 0);
  }
});

Deno.test('on AWS a check that fails never becomes a user nor asks Supabase', async () => {
  const { calls, fetch } = auth(() => Response.json({ id: USER }));
  const verifyCaller = () => Promise.reject(new Error('unavailable'));
  await assert.rejects(idOf({ fetch, verifyCaller }), /unavailable/u);
  assert.equal(calls.length, 0);
});
