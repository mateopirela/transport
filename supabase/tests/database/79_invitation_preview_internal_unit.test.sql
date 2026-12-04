-- T4 · The invitation preview never names the internal business unit
-- (D19-E1):
--   * an operator invited to the internal unit of a company that registered
--     none gets an empty list of units, for anon and for a session, with the
--     rest of the preview as before;
--   * once the Gerente registers a unit (the same row, renamed), the same
--     link names it; a coordinator link lists its registered units;
--   * a link whose only unit is archived is still dead (22023), like an
--     unknown token;
--   * the function keeps one signature, its grants (anon by design, G1b),
--     security definer and a fixed search_path.
begin;
create extension if not exists pgtap with schema extensions;

select plan(11);

create schema tests;
grant usage on schema tests to anon, authenticated;

create function tests.new_user(p_id uuid, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (p_id, 'authenticated', 'authenticated', p_id::text || '@t4ip.test', now(), null,
          jsonb_build_object('role', p_role, 'phone', '+525500000000', 'full_name', 'Gerente T4'),
          now(), now());
$$;

create function tests.login(p_id uuid)
returns void
language sql
as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;

create table tests.tokens (name text primary key, token text not null);
grant select, insert on tests.tokens to anon, authenticated;

create function tests.token(p_name text)
returns text
language sql
stable
as $$ select token from tests.tokens where name = p_name $$;

grant execute on all functions in schema tests to anon, authenticated;

-- Fixtures: a carrier company that registered no unit (its trigger creates
-- the internal one) and its Gerente.
select tests.new_user('a7900000-0000-4000-8000-000000000001', 'manager');
insert into public.companies (id, type, legal_name, rfc, status) values
  ('c7900000-0000-4000-8000-000000000001', 'carrier', 'Fletes T4 SA de CV', 'FTC040404CD4', 'approved');
update public.profiles set company_id = 'c7900000-0000-4000-8000-000000000001'
where id = 'a7900000-0000-4000-8000-000000000001';

select is(
  (select array_agg(b.is_default) from public.business_units b
   where b.company_id = 'c7900000-0000-4000-8000-000000000001' and b.archived_at is null),
  array[true],
  'the company starts with one internal unit'
);

set local role authenticated;
select tests.login('a7900000-0000-4000-8000-000000000001');
insert into tests.tokens
select 'operator', token
from public.create_invitation(
  'operator',
  (select array_agg(b.id) from public.business_units b where b.company_id = 'c7900000-0000-4000-8000-000000000001'),
  null, 'Nuevo Operador', 168, '81 2222 3333');
reset role;

-- ---------------------------------------------------------------------------
-- The internal unit is never named
-- ---------------------------------------------------------------------------
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select is(
  (select business_unit_names from public.invitation_preview(tests.token('operator'))),
  '{}'::text[],
  'anon: the preview of an invitation to the internal unit lists no unit'
);
select is(
  (select array[kind::text, company_legal_name, inviter_name, invitee_name, invitee_phone]
   from public.invitation_preview(tests.token('operator'))),
  array['operator', 'Fletes T4 SA de CV', 'Gerente T4', 'Nuevo Operador', '+528122223333'],
  'anon: the rest of the preview is as before'
);
reset role;

set local role authenticated;
select tests.login('a7900000-0000-4000-8000-000000000001');
select is(
  (select business_unit_names from public.invitation_preview(tests.token('operator'))),
  '{}'::text[],
  'a session gets the same empty list'
);

-- ---------------------------------------------------------------------------
-- Registered units are named
-- ---------------------------------------------------------------------------
select lives_ok($$ select public.create_business_unit('Norte') $$, 'the Gerente registers the first unit');
select is(
  (select business_unit_names from public.invitation_preview(tests.token('operator'))),
  array['Norte'],
  'the same link names the unit once it is a registered one'
);

select lives_ok($$ select public.create_business_unit('Sur') $$, 'and a second unit');
insert into tests.tokens
select 'coordinator', token
from public.create_invitation(
  'coordinator',
  (select array_agg(b.id) from public.business_units b where b.company_id = 'c7900000-0000-4000-8000-000000000001'),
  null, 'Coordinadora');
insert into tests.tokens
select 'sur', token
from public.create_invitation(
  'operator',
  (select array_agg(b.id) from public.business_units b
   where b.company_id = 'c7900000-0000-4000-8000-000000000001' and b.name = 'Sur'),
  null, 'Operador del Sur');
select is(
  (select business_unit_names from public.invitation_preview(tests.token('coordinator'))),
  array['Norte', 'Sur'],
  'a coordinator link lists its registered units, by name'
);
reset role;

-- ---------------------------------------------------------------------------
-- Dead links stay dead, with the same answer
-- ---------------------------------------------------------------------------
update public.business_units set archived_at = now()
where company_id = 'c7900000-0000-4000-8000-000000000001' and name = 'Sur';

set local role anon;
select throws_ok(
  $$ select * from public.invitation_preview(tests.token('sur')) $$,
  '22023', 'invalid or expired invitation', 'a link whose only unit is archived is dead'
);
select throws_ok(
  $$ select * from public.invitation_preview(repeat('a', 43)) $$,
  '22023', 'invalid or expired invitation', 'an unknown token gets the same answer'
);
reset role;

select ok(
  has_function_privilege('anon', 'public.invitation_preview(text)', 'execute')
  and has_function_privilege('authenticated', 'public.invitation_preview(text)', 'execute')
  and (select count(*) = 1 and bool_and(p.prosecdef) and bool_and(p.proconfig @> array['search_path=""'])
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'invitation_preview'),
  'invitation_preview keeps one signature, its grants, security definer and a fixed search_path'
);

select * from finish();
rollback;
