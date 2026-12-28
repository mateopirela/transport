import { expect, test } from '@playwright/test';
import { hidesInternalChat } from '@transport/shared';

import { signInAs, type Client } from '../support/actors';
import type { DemoUser } from '../support/demo';

// Who reads the phone of a teammate through the API (Y2). No browser: these are
// the requests themselves. Two things at once: an account whose screens show no
// phone of a teammate gets none, and the queries of the Android app already
// installed (0.3.0) answer what they answered. Those are copied here on purpose
// from that version, and must not follow the code: phones in the street keep
// sending them. The whole matrix of roles is in pgTAP (163).

const APP_0_3_0 = {
  /** apps/mobile/src/lib/profile.ts: every account, each time the app opens. */
  profile:
    'role, company_id, full_name, phone, companies(legal_name, status, status_reason, is_owner_operator), terms_acceptances(terms_version)',
  terms: ['terms_acceptances.terms_version', '2026-11-10'],
  /** apps/mobile/src/lib/company-api.ts: Mi empresa, for the Gerente. */
  coordinators: 'id, full_name, phone',
} as const;

async function me(client: Client): Promise<{ id: string; companyId: string }> {
  const { data } = await client.auth.getUser();
  const id = data.user?.id ?? '';
  const profile = await client.from('profiles').select('company_id').eq('id', id).single();
  return { id, companyId: profile.data?.company_id ?? '' };
}

test('the installed app still opens the account of every role', async () => {
  for (const user of ['jorge', 'andrea', 'pedro', 'jose', 'ana'] satisfies DemoUser[]) {
    const client = await signInAs(user);
    const { id, companyId } = await me(client);
    const { data, error } = await client
      .from('profiles')
      .select(APP_0_3_0.profile)
      .eq('id', id)
      .eq(...APP_0_3_0.terms)
      .maybeSingle();
    expect(error, user).toBeNull();
    expect(data?.company_id, user).toBe(companyId);
    expect(data?.phone, user).toMatch(/^\+52\d{10}$/u);
    expect(data?.companies?.legal_name, user).toBeTruthy();
    expect(data?.terms_acceptances.length, user).toBe(1);
    // "Completa tu teléfono": the app writes its own row.
    const saved = await client.from('profiles').update({ phone: data?.phone }).eq('id', id);
    expect(saved.error, user).toBeNull();
  }
});

test('the Gerente keeps the phones of the coordinators, and the app its count', async () => {
  const jorge = await signInAs('jorge');
  const { companyId } = await me(jorge);
  const coordinators = await jorge
    .from('profiles')
    .select(APP_0_3_0.coordinators)
    .eq('company_id', companyId)
    .eq('role', 'coordinator')
    .order('full_name')
    .order('id')
    .range(0, 999);
  expect(coordinators.error).toBeNull();
  expect(coordinators.data?.length).toBeGreaterThanOrEqual(2);
  for (const row of coordinators.data ?? []) expect(row.phone).toMatch(/^\+52\d{10}$/u);

  // The app counts the accounts of the company to hide the internal chat of a
  // hombre-camión who works alone; it only looks at it for the Gerente of one.
  const jose = await signInAs('jose');
  const own = await me(jose);
  const count = await jose
    .from('profiles')
    .select('id', { count: 'exact', head: true })
    .eq('company_id', own.companyId);
  expect(count.error).toBeNull();
  const team = await jose.rpc('company_teammates');
  expect(count.count).toBe(team.data?.length);
  expect(hidesInternalChat({ isOwnerOperator: true, staffCount: count.count ?? 0 })).toBe(
    (team.data?.length ?? 0) <= 1,
  );
});

test('a coordinator, an operator and a client read the names of their company, no phone', async () => {
  for (const user of ['andrea', 'pedro', 'ana'] satisfies DemoUser[]) {
    const client = await signInAs(user);
    const { id, companyId } = await me(client);
    // Everything the API has to offer about the people of the company.
    const rows = await client.from('profiles').select('*').eq('company_id', companyId);
    expect(rows.error, user).toBeNull();
    expect(
      rows.data?.map((row) => row.id),
      user,
    ).toEqual([id]);

    const team = await client.rpc('company_teammates');
    expect(team.error, user).toBeNull();
    expect(
      team.data?.map((row) => row.user_id),
      user,
    ).toContain(id);
    for (const row of team.data ?? []) {
      expect(Object.keys(row).sort(), user).toEqual(['full_name', 'user_id']);
    }
  }
  // The phone to call the operator of a trip is the one of the fleet, as before.
  const andrea = await signInAs('andrea');
  const operators = await andrea.from('operators').select('full_name, phone');
  expect(operators.data?.some((row) => row.phone !== null)).toBe(true);
});
