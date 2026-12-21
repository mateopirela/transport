-- pgTAP: client load requirements, Logística quotes and Logística-only publishing.
--
-- Fixture assumptions (adjust to the real schema if a name differs):
--   profiles(id, role, company_id), companies(id, name), vehicles(...), loads(...).
--   Roles: 'shipper', 'logistics', 'carrier_manager', 'carrier_coordinator', 'carrier_operator'.
--   Catalog/validation failures raise check_violation (23514).
--   Direct writes on load_quotes are denied (42501); transitions go through the RPCs.

begin;

select plan(50);

-- ---------------------------------------------------------------------------
-- Helper: can the current role read manager_notes of a load? (false on denied)
-- ---------------------------------------------------------------------------
create or replace function public.tests_can_read_manager_notes(p_id uuid)
returns boolean
language plpgsql
security invoker
as $$
declare
  v text;
begin
  select manager_notes into v from public.loads where id = p_id;
  return v is not null;
exception
  when insufficient_privilege then
    return false;
end;
$$;

grant execute on function public.tests_can_read_manager_notes(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Schema
-- ---------------------------------------------------------------------------
select has_table('public', 'load_quotes', 'load_quotes table exists');
select has_table('public', 'vehicle_axle_configs', 'vehicle_axle_configs catalog exists');

select is(
  (select count(*) from information_schema.columns
    where table_schema = 'public'
      and table_name = 'loads'
      and column_name = any (array[
        'equipment_type', 'trailer_length_ft', 'trailer_axles', 'tractor_axles',
        'extra_requirements', 'manager_notes', 'price_excludes_vat', 'proposed_price_cents',
        'loading_minutes', 'unloading_minutes', 'include_tolls', 'toll_estimate_cents',
        'declared_value_cents', 'insurance_requirements'
      ])),
  14::bigint,
  'loads has all the new requirement columns'
);

select hasnt_column('public', 'loads', 'carrier_notes', 'carrier_notes was renamed to manager_notes');

select is(
  (select relrowsecurity from pg_class where oid = 'public.load_quotes'::regclass),
  true,
  'RLS enabled on load_quotes'
);

select is(
  (select relrowsecurity from pg_class where oid = 'public.vehicle_axle_configs'::regclass),
  true,
  'RLS enabled on vehicle_axle_configs'
);

select is(
  has_table_privilege('anon', 'public.load_quotes', 'select'),
  false,
  'anon cannot read load_quotes'
);

select is(
  has_table_privilege('authenticated', 'public.load_quotes', 'insert')
    or has_table_privilege('authenticated', 'public.load_quotes', 'update')
    or has_table_privilege('authenticated', 'public.load_quotes', 'delete'),
  false,
  'authenticated has no direct write privileges on load_quotes'
);

select has_function('public'::name, 'logistics_send_quote'::name, 'logistics_send_quote RPC exists');
select has_function('public'::name, 'client_accept_quote'::name, 'client_accept_quote RPC exists');
select has_function('public'::name, 'client_reject_quote'::name, 'client_reject_quote RPC exists');
select has_function('public'::name, 'logistics_publish_load'::name, 'logistics_publish_load RPC exists');

select cmp_ok(
  (select count(*) from public.vehicle_axle_configs),
  '>',
  0::bigint,
  'axle config catalog is seeded'
);

-- ---------------------------------------------------------------------------
-- Fixtures (as postgres)
-- ---------------------------------------------------------------------------
insert into auth.users (id, email)
values
  ('00000000-0000-0000-0000-0000000000a1', 'client-a@test.local'),
  ('00000000-0000-0000-0000-0000000000a2', 'client-b@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'logistics@test.local'),
  ('00000000-0000-0000-0000-0000000000c1', 'manager-a@test.local'),
  ('00000000-0000-0000-0000-0000000000c2', 'coordinator-a@test.local'),
  ('00000000-0000-0000-0000-0000000000c3', 'operator-a@test.local'),
  ('00000000-0000-0000-0000-0000000000d1', 'manager-b@test.local')
on conflict (id) do nothing;

insert into public.companies (id, name)
values
  ('00000000-0000-0000-0000-00000000e001', 'Carrier A'),
  ('00000000-0000-0000-0000-00000000e002', 'Carrier B')
on conflict (id) do nothing;

insert into public.profiles (id, role, company_id)
values
  ('00000000-0000-0000-0000-0000000000a1', 'shipper', null),
  ('00000000-0000-0000-0000-0000000000a2', 'shipper', null),
  ('00000000-0000-0000-0000-0000000000b1', 'logistics', null),
  ('00000000-0000-0000-0000-0000000000c1', 'carrier_manager', '00000000-0000-0000-0000-00000000e001'),
  ('00000000-0000-0000-0000-0000000000c2', 'carrier_coordinator', '00000000-0000-0000-0000-00000000e001'),
  ('00000000-0000-0000-0000-0000000000c3', 'carrier_operator', '00000000-0000-0000-0000-00000000e001'),
  ('00000000-0000-0000-0000-0000000000d1', 'carrier_manager', '00000000-0000-0000-0000-00000000e002')
on conflict (id) do update
  set role = excluded.role, company_id = excluded.company_id;

-- Carrier A has a compatible unit; Carrier B has no fleet.
insert into public.vehicles (id, company_id, equipment_type, trailer_length_ft, trailer_axles, tractor_axles, capacity_kg, plates)
values (
  '00000000-0000-0000-0000-00000000f001',
  '00000000-0000-0000-0000-00000000e001',
  'platform', 40, 3, 3, 28000, 'AAA-001-A'
);

-- load1: client A, pending Logística (quote flow)
-- load2: published, compatible with Carrier A
-- load3: published, incompatible (refrigerated 53ft)
-- load4: client B, pending Logística
insert into public.loads (
  id, shipper_id, status, equipment_type, trailer_length_ft, trailer_axles, tractor_axles,
  weight_kg, loading_minutes, unloading_minutes, manager_notes, extra_requirements
)
values
  ('00000000-0000-0000-0000-000000000101', '00000000-0000-0000-0000-0000000000a1', 'pending_logistics',
   'platform', 40, 3, 3, 20000, 30, 30, 'secret notes 1', 'straps required'),
  ('00000000-0000-0000-0000-000000000102', '00000000-0000-0000-0000-0000000000a1', 'published',
   'platform', 40, 3, 3, 20000, 30, 30, 'secret notes 2', 'tarp required'),
  ('00000000-0000-0000-0000-000000000103', '00000000-0000-0000-0000-0000000000a1', 'published',
   'refrigerated', 53, 3, 3, 20000, 30, 30, 'secret notes 3', null),
  ('00000000-0000-0000-0000-000000000104', '00000000-0000-0000-0000-0000000000a2', 'pending_logistics',
   'platform', 40, 3, 3, 15000, 30, 30, null, null);

-- ---------------------------------------------------------------------------
-- Equipment / size / axle validation (as postgres; triggers/checks still fire)
-- ---------------------------------------------------------------------------
select lives_ok(
  $$insert into public.loads (id, shipper_id, status, equipment_type, trailer_length_ft, trailer_axles, tractor_axles, weight_kg)
    values ('00000000-0000-0000-0000-000000000105', '00000000-0000-0000-0000-0000000000a1',
            'pending_logistics', 'platform', 40, 3, 3, 18000)$$,
  'platform 40ft with 3 trailer axles is accepted'
);

select throws_ok(
  $$insert into public.loads (id, shipper_id, status, equipment_type, trailer_length_ft, trailer_axles, tractor_axles, weight_kg)
    values ('00000000-0000-0000-0000-000000000106', '00000000-0000-0000-0000-0000000000a1',
            'pending_logistics', 'platform', 40, 7, 3, 18000)$$,
  '23514',
  null,
  'invalid trailer axle count for the type/size is rejected'
);

select throws_ok(
  $$insert into public.loads (id, shipper_id, status, equipment_type, trailer_length_ft, trailer_axles, tractor_axles, weight_kg)
    values ('00000000-0000-0000-0000-000000000107', '00000000-0000-0000-0000-0000000000a1',
            'pending_logistics', 'platform', 99, 3, 3, 18000)$$,
  '23514',
  null,
  'invalid trailer size for the type is rejected'
);

select throws_ok(
  $$insert into public.loads (id, shipper_id, status, equipment_type, trailer_length_ft, trailer_axles, tractor_axles, weight_kg)
    values ('00000000-0000-0000-0000-000000000108', '00000000-0000-0000-0000-0000000000a1',
            'pending_logistics', 'spaceship', 40, 3, 3, 18000)$$,
  '23514',
  null,
  'unknown equipment type is rejected'
);

select throws_ok(
  $$insert into public.loads (id, shipper_id, status, equipment_type, trailer_length_ft, trailer_axles, tractor_axles, weight_kg)
    values ('00000000-0000-0000-0000-000000000109', '00000000-0000-0000-0000-0000000000a1',
            'pending_logistics', 'platform', 40, 3, 9, 18000)$$,
  '23514',
  null,
  'invalid tractor axle count is rejected'
);

-- ---------------------------------------------------------------------------
-- Client A: own loads only, no direct quote writes
-- ---------------------------------------------------------------------------
reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
set local role authenticated;

select is(
  (select count(*) from public.loads where id = '00000000-0000-0000-0000-000000000101'),
  1::bigint,
  'client A sees own load'
);

select throws_ok(
  $$insert into public.load_quotes (load_id, version, amount_cents, status, created_by)
    values ('00000000-0000-0000-0000-000000000101', 1, 100000, 'sent', '00000000-0000-0000-0000-0000000000a1')$$,
  '42501',
  null,
  'client cannot insert quotes directly'
);

select throws_ok(
  $$select public.logistics_send_quote(
      p_load_id := '00000000-0000-0000-0000-000000000101', p_amount_cents := 100000, p_toll_cents := 0)$$,
  'client cannot send a Logística quote'
);

-- ---------------------------------------------------------------------------
-- Client B: cannot see client A load
-- ---------------------------------------------------------------------------
reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000a2', 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', true);
set local role authenticated;

select is(
  (select count(*) from public.loads where id = '00000000-0000-0000-0000-000000000101'),
  0::bigint,
  'client B cannot see client A load'
);

-- ---------------------------------------------------------------------------
-- Logística: direct writes denied, quote via RPC, publish needs acceptance
-- ---------------------------------------------------------------------------
reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000b1', 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
set local role authenticated;

select throws_ok(
  $$insert into public.load_quotes (load_id, version, amount_cents, status, created_by)
    values ('00000000-0000-0000-0000-000000000101', 1, 100000, 'sent', '00000000-0000-0000-0000-0000000000b1')$$,
  '42501',
  null,
  'Logística cannot insert quotes directly either'
);

select lives_ok(
  $$select public.logistics_send_quote(
      p_load_id := '00000000-0000-0000-0000-000000000101', p_amount_cents := 100000, p_toll_cents := 5000)$$,
  'Logística sends a quote through the RPC'
);

select is(
  (select status::text from public.load_quotes where load_id = '00000000-0000-0000-0000-000000000101'),
  'sent',
  'quote is in status sent'
);

select throws_ok(
  $$select public.logistics_publish_load('00000000-0000-0000-0000-000000000101')$$,
  'cannot publish before the client accepts the quote'
);

-- ---------------------------------------------------------------------------
-- Quote visibility: client A yes, client B no, carrier no
-- ---------------------------------------------------------------------------
reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
set local role authenticated;

select is(
  (select count(*) from public.load_quotes),
  1::bigint,
  'client A sees the quote of their own load'
);

reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000a2', 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', true);
set local role authenticated;

select is(
  (select count(*) from public.load_quotes),
  0::bigint,
  'client B sees no quotes from other clients'
);

reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000c1', 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', true);
set local role authenticated;

select is(
  (select count(*) from public.load_quotes),
  0::bigint,
  'carrier manager sees no client quotes'
);

-- ---------------------------------------------------------------------------
-- Client B cannot accept client A quote
-- ---------------------------------------------------------------------------
reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000a2', 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', true);
set local role authenticated;

select throws_ok(
  $$select public.client_accept_quote(
      (select id from public.load_quotes where load_id = '00000000-0000-0000-0000-000000000101' limit 1))$$,
  'client B cannot accept a quote of another client'
);

-- ---------------------------------------------------------------------------
-- Client A: edit times before acceptance, accept, then edits are blocked
-- ---------------------------------------------------------------------------
reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
set local role authenticated;

select lives_ok(
  $$update public.loads set loading_minutes = 45 where id = '00000000-0000-0000-0000-000000000101'$$,
  'client can edit load times before accepting the quote'
);

select lives_ok(
  $$select public.client_accept_quote(
      (select id from public.load_quotes where load_id = '00000000-0000-0000-0000-000000000101' and status = 'sent'))$$,
  'client A accepts the quote through the RPC'
);

reset role;
select is(
  (select status::text from public.load_quotes where load_id = '00000000-0000-0000-0000-000000000101'),
  'accepted',
  'quote is in status accepted'
);

select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
set local role authenticated;

select throws_ok(
  $$select public.client_reject_quote(
      (select id from public.load_quotes where load_id = '00000000-0000-0000-0000-000000000101' limit 1))$$,
  'client cannot reject a quote already accepted'
);

select throws_ok(
  $$update public.loads set loading_minutes = 60 where id = '00000000-0000-0000-0000-000000000101'$$,
  'client cannot edit loading time after acceptance'
);

select throws_ok(
  $$update public.loads set unloading_minutes = 60 where id = '00000000-0000-0000-0000-000000000101'$$,
  'client cannot edit unloading time after acceptance'
);

reset role;
select is(
  (select loading_minutes from public.loads where id = '00000000-0000-0000-0000-000000000101'),
  45,
  'loading time is unchanged after the blocked edit'
);

-- ---------------------------------------------------------------------------
-- Publishing: only Logística, only after acceptance
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000c1', 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', true);
set local role authenticated;

select throws_ok(
  $$select public.logistics_publish_load('00000000-0000-0000-0000-000000000101')$$,
  'carrier manager cannot publish a load'
);

reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000b1', 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
set local role authenticated;

select lives_ok(
  $$select public.logistics_publish_load('00000000-0000-0000-0000-000000000101')$$,
  'Logística publishes the load after acceptance'
);

reset role;
select is(
  (select status::text from public.loads where id = '00000000-0000-0000-0000-000000000101'),
  'published',
  'load is published after the RPC'
);

-- ---------------------------------------------------------------------------
-- manager_notes visibility
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000c1', 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', true);
set local role authenticated;

select is(
  public.tests_can_read_manager_notes('00000000-0000-0000-0000-000000000102'),
  true,
  'carrier manager reads manager_notes'
);

reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000c2', 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c2', true);
set local role authenticated;

select is(
  public.tests_can_read_manager_notes('00000000-0000-0000-0000-000000000102'),
  false,
  'coordinator cannot read manager_notes'
);

reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000c3', 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c3', true);
set local role authenticated;

select is(
  public.tests_can_read_manager_notes('00000000-0000-0000-0000-000000000102'),
  false,
  'operator cannot read manager_notes'
);

reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
set local role authenticated;

select is(
  public.tests_can_read_manager_notes('00000000-0000-0000-0000-000000000103'),
  false,
  'client cannot read manager_notes even on their own load'
);

-- ---------------------------------------------------------------------------
-- Carrier visibility: published AND compatible unit in the fleet
-- ---------------------------------------------------------------------------
reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000c1', 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', true);
set local role authenticated;

select is(
  (select count(*) from public.loads where id = '00000000-0000-0000-0000-000000000102'),
  1::bigint,
  'carrier with a compatible unit sees the published load'
);

select is(
  (select count(*) from public.loads where id = '00000000-0000-0000-0000-000000000103'),
  0::bigint,
  'carrier does not see a published load without a compatible unit'
);

select is(
  (select count(*) from public.loads where id = '00000000-0000-0000-0000-000000000104'),
  0::bigint,
  'carrier does not see an unpublished load'
);

reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000d1', 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', true);
set local role authenticated;

select is(
  (select count(*) from public.loads where id = '00000000-0000-0000-0000-000000000102'),
  0::bigint,
  'carrier without fleet sees no loads'
);

-- ---------------------------------------------------------------------------
-- No carrier rate or margin exposed through quotes; anon sees nothing
-- ---------------------------------------------------------------------------
reset role;

select is(
  (select count(*) from information_schema.columns
    where table_schema = 'public'
      and table_name = 'load_quotes'
      and column_name ~ '(carrier|margin)'),
  0::bigint,
  'load_quotes has no carrier rate or margin columns'
);

set local role anon;

select is(
  (select count(*) from public.loads),
  0::bigint,
  'anon sees no loads'
);

reset role;

select * from finish();

rollback;