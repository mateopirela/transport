-- P3 · Novedades: every signed-in account reads the summaries of integrated
-- requests (anyone's), and nothing else of them; anon reads nothing.
begin;
create extension if not exists pgtap with schema extensions;

select plan(10);

-- Only the requests' summaries here: the manual entries (80) are set aside.
delete from public.changelog_entries;

create schema tests;
grant usage on schema tests to anon, authenticated;

create function tests.new_user(p_id uuid)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values (p_id, 'authenticated', 'authenticated', p_id::text || '@changelog.test', now(),
          jsonb_build_object('role', 'shipper', 'phone', '+525500000000', 'full_name', 'Prueba'), now(), now());
$$;

select tests.new_user('00000000-0000-0000-0000-0000000000a1');
select tests.new_user('00000000-0000-0000-0000-0000000000b1');

-- A's requests: one integrated with a summary, one integrated without, one in review.
insert into public.pipeline_requests (id, submitted_by, description, status, client_summary) values
  ('00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000a1', 'Texto privado de A: RFC y teléfono', 'notified', 'Se agregó un filtro por fecha en la lista de cargas.'),
  ('00000000-0000-0000-0000-00000000c002', '00000000-0000-0000-0000-0000000000a1', 'Otra petición privada de A', 'notified', null),
  ('00000000-0000-0000-0000-00000000c003', '00000000-0000-0000-0000-0000000000a1', 'Petición todavía en revisión', 'reviewing', 'Aún no integrado');

set local role service_role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select is(
  public.pipeline_transition('00000000-0000-0000-0000-00000000c001', 'merged', 'notifier', 'Integrado') ->> 'merged_at' is not null,
  true,
  'pipeline_transition stamps merged_at when a request is merged'
);
select public.pipeline_transition('00000000-0000-0000-0000-00000000c002', 'merged', 'notifier', 'Integrado');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', '00000000-0000-0000-0000-0000000000b1', 'role', 'authenticated')::text, true);

select is((select count(*)::int from public.pipeline_changelog()), 1, 'another account sees the integrated change');
select is(
  (select summary from public.pipeline_changelog()),
  'Se agregó un filtro por fecha en la lista de cargas.',
  'the feed shows the client summary'
);
select is((select total from public.pipeline_changelog()), 1::bigint, 'the feed returns its total');
select is((select count(*)::int from public.pipeline_changelog(20, 1)), 0, 'the feed pages with an offset');

-- Two changes integrated at the same instant page in a stable order.
reset role;
insert into public.pipeline_requests (submitted_by, description, status, merged_at, client_summary)
select '00000000-0000-0000-0000-0000000000a1', 'Petición privada ' || n, 'merged', '2026-12-01 12:00-06', 'Cambio empatado ' || n
from generate_series(1, 4) n;
set local role authenticated;
select is(
  (select array_agg(summary order by summary) from (
     select summary from public.pipeline_changelog(2, 1)
     union all
     select summary from public.pipeline_changelog(2, 3)
   ) p),
  array['Cambio empatado 1', 'Cambio empatado 2', 'Cambio empatado 3', 'Cambio empatado 4'],
  'pages over tied dates neither repeat nor skip a change'
);
select is(
  (select count(*)::int from public.pipeline_changelog() c where c.summary like '%privad%'),
  0,
  'the feed never shows the original description'
);
select is((select count(*)::int from public.pipeline_requests), 0, 'the feed does not open the requests themselves');
select throws_ok(
  $$ update public.pipeline_requests set merged_at = now() $$,
  '42501', null,
  'clients cannot write merged_at'
);

reset role;
set local role anon;
select throws_ok(
  $$ select * from public.pipeline_changelog() $$,
  '42501', null,
  'anon cannot read the feed'
);

select * from finish();
rollback;
