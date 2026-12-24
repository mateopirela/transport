-- pgTAP: el dueño de Logística (JP) ejecuta las RPC administrativas desde
-- Logística sin rol admin; empleados, clientes y transportistas siguen bloqueados.
begin;

select plan(14);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000a0001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'jp-owner@example.test', 'x', now(), now(), now(), '{}', '{}'),
  ('00000000-0000-0000-0000-0000000a0002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'jp-employee@example.test', 'x', now(), now(), now(), '{}', '{}'),
  ('00000000-0000-0000-0000-0000000a0003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'jp-client@example.test', 'x', now(), now(), now(), '{}', '{}'),
  ('00000000-0000-0000-0000-0000000a0004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'jp-carrier@example.test', 'x', now(), now(), now(), '{}', '{}'),
  ('00000000-0000-0000-0000-0000000a0005', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'jp-admin@example.test', 'x', now(), now(), now(), '{}', '{}')
on conflict (id) do nothing;

-- Roles: owner and employee of Logística, plain client, carrier, and a platform admin.
update public.profiles set role = 'logistics' where id in (
  '00000000-0000-0000-0000-0000000a0001',
  '00000000-0000-0000-0000-0000000a0002'
);
update public.profiles set role = 'client' where id = '00000000-0000-0000-0000-0000000a0003';
update public.profiles set role = 'carrier' where id = '00000000-0000-0000-0000-0000000a0004';
update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-0000000a0005';

-- The owner is flagged in the logistics team table; the employee is not.
insert into public.logistics_team_members (user_id, is_owner)
values
  ('00000000-0000-0000-0000-0000000a0001', true),
  ('00000000-0000-0000-0000-0000000a0002', false)
on conflict (user_id) do update set is_owner = excluded.is_owner;

-- Helper to switch the effective session user.
create or replace function pg_temp.act_as(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

grant execute on function pg_temp.act_as(uuid) to public;

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------
select has_function('public', 'is_logistics_owner', 'is_logistics_owner() exists');
select has_function('public', 'admin_set_platform_setting', array['text', 'jsonb'],
  'admin_set_platform_setting(text, jsonb) exists');

-- ---------------------------------------------------------------------------
-- Owner (JP) can run admin operations without the admin role
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000a0001');

select is(public.is_logistics_owner(), true, 'owner is recognised as logistics owner');

select lives_ok(
  $$select public.admin_set_platform_setting('support_contact_email', to_jsonb('soporte@example.test'::text))$$,
  'owner can update platform settings from Logística'
);

select lives_ok(
  $$select count(*) from public.admin_list_audit_log(50, 0)$$,
  'owner can read the platform audit log'
);

-- The change made by the owner is audited.
reset role;
select ok(
  exists (
    select 1
    from public.audit_log
    where actor_id = '00000000-0000-0000-0000-0000000a0001'
      and action ilike '%setting%'
  ),
  'owner admin change is recorded in the audit log'
);

-- ---------------------------------------------------------------------------
-- Logistics employee (non-owner) stays blocked
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000a0002');

select is(public.is_logistics_owner(), false, 'employee is not a logistics owner');

select throws_ok(
  $$select public.admin_set_platform_setting('support_contact_email', to_jsonb('x@example.test'::text))$$,
  null,
  null,
  'employee cannot update platform settings'
);

select throws_ok(
  $$select count(*) from public.admin_list_audit_log(50, 0)$$,
  null,
  null,
  'employee cannot read the platform audit log'
);

-- ---------------------------------------------------------------------------
-- Client stays blocked
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000a0003');

select throws_ok(
  $$select public.admin_set_platform_setting('support_contact_email', to_jsonb('x@example.test'::text))$$,
  null,
  null,
  'client cannot update platform settings'
);

-- ---------------------------------------------------------------------------
-- Carrier stays blocked
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000a0004');

select throws_ok(
  $$select public.admin_set_platform_setting('support_contact_email', to_jsonb('x@example.test'::text))$$,
  null,
  null,
  'carrier cannot update platform settings'
);

-- ---------------------------------------------------------------------------
-- Platform admin keeps access (no regression)
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000a0005');

select lives_ok(
  $$select public.admin_set_platform_setting('support_contact_email', to_jsonb('admin@example.test'::text))$$,
  'platform admin can still update platform settings'
);

-- ---------------------------------------------------------------------------
-- Anonymous is blocked
-- ---------------------------------------------------------------------------
reset role;
select set_config('request.jwt.claims', '', true);
set local role anon;

select throws_ok(
  $$select public.admin_set_platform_setting('support_contact_email', to_jsonb('x@example.test'::text))$$,
  null,
  null,
  'anonymous cannot update platform settings'
);

reset role;

select * from finish();

rollback;