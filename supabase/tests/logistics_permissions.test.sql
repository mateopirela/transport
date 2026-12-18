begin;

select plan(58);

-- ---------------------------------------------------------------------------
-- Assumptions about the rest of the schema (adjust in one place if they differ):
--   * auth.users + public.profiles(id, role); the logistics owner (main JP
--     profile) has role 'logistics_owner', employees have 'logistics_employee'.
--   * logistics_member_permissions(user_id, permission, granted_by, ...)
--   * public.loads / public.trips are the cargas / viajes tables.
--   * public.audit_log receives one row per set_logistics_permissions call.
-- ---------------------------------------------------------------------------

-- ===========================================================================
-- Structure: RLS enabled, grants locked down
-- ===========================================================================
select has_table('public', 'logistics_member_permissions', 'permissions table exists');

select ok(
  (select relrowsecurity from pg_class
    where oid = 'public.logistics_member_permissions'::regclass),
  'RLS enabled on logistics_member_permissions'
);

select ok(
  (select relrowsecurity from pg_class where oid = 'public.logistics_expenses'::regclass),
  'RLS enabled on logistics_expenses'
);

select ok(
  (select relrowsecurity from pg_class where oid = 'public.logistics_budgets'::regclass),
  'RLS enabled on logistics_budgets'
);

select ok(
  not has_table_privilege('anon', 'public.logistics_member_permissions', 'select'),
  'anon cannot select logistics_member_permissions'
);

select ok(
  not has_table_privilege('authenticated', 'public.logistics_member_permissions', 'insert'),
  'authenticated has no direct INSERT on logistics_member_permissions'
);

select ok(
  not has_table_privilege('authenticated', 'public.logistics_member_permissions', 'update'),
  'authenticated has no direct UPDATE on logistics_member_permissions'
);

select ok(
  not has_table_privilege('authenticated', 'public.logistics_member_permissions', 'delete'),
  'authenticated has no direct DELETE on logistics_member_permissions'
);

select ok(
  not exists (
    select 1
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in (
         'set_logistics_permissions', 'list_logistics_team',
         'logistics_finance_summary', 'logistics_cash_flow', 'logistics_trip_margins',
         'create_expense', 'update_expense', 'delete_expense', 'upsert_budget'
       )
       and has_function_privilege('anon', p.oid, 'execute')
  ),
  'anon cannot execute permission or finance RPCs'
);

select ok(
  not has_table_privilege('anon', 'public.logistics_expenses', 'select'),
  'anon cannot select logistics_expenses'
);

select ok(
  not has_table_privilege('anon', 'public.logistics_budgets', 'select'),
  'anon cannot select logistics_budgets'
);

select ok(
  not (
    has_table_privilege('authenticated', 'public.logistics_expenses', 'insert')
    or has_table_privilege('authenticated', 'public.logistics_expenses', 'update')
    or has_table_privilege('authenticated', 'public.logistics_expenses', 'delete')
  ),
  'authenticated has no direct writes on logistics_expenses (RPC only)'
);

select ok(
  not (
    has_table_privilege('authenticated', 'public.logistics_budgets', 'insert')
    or has_table_privilege('authenticated', 'public.logistics_budgets', 'update')
    or has_table_privilege('authenticated', 'public.logistics_budgets', 'delete')
  ),
  'authenticated has no direct writes on logistics_budgets (RPC only)'
);

-- ===========================================================================
-- Fixtures (as postgres)
-- ===========================================================================
insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('a0000000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'owner@logistics.test', '{}', '{}', now(), now()),
  ('a0000000-0000-0000-0000-000000000002', 'authenticated', 'authenticated', 'emp-a@logistics.test', '{}', '{}', now(), now()),
  ('a0000000-0000-0000-0000-000000000003', 'authenticated', 'authenticated', 'emp-b@logistics.test', '{}', '{}', now(), now());

insert into public.profiles (id, role)
values
  ('a0000000-0000-0000-0000-000000000001', 'logistics_owner'),
  ('a0000000-0000-0000-0000-000000000002', 'logistics_employee'),
  ('a0000000-0000-0000-0000-000000000003', 'logistics_employee')
on conflict (id) do update set role = excluded.role;

-- Employee B starts with tab:cargas only.
insert into public.logistics_member_permissions (user_id, permission, granted_by)
values (
  'a0000000-0000-0000-0000-000000000003',
  'tab:cargas',
  'a0000000-0000-0000-0000-000000000001'
);

-- One expense so that "employees see nothing" is not vacuous.
insert into public.logistics_expenses (category, amount, "date", notes)
values ('fuel', 10000, date '2027-01-15', 'pgTAP fixture');

select set_config('test.audit_before', (select count(*) from public.audit_log)::text, false);

-- ===========================================================================
-- Owner
-- ===========================================================================
select set_config('request.jwt.claims',
  json_build_object('sub', 'a0000000-0000-0000-0000-000000000001', 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-000000000001', true);
set local role authenticated;

select ok(public.is_logistics_owner(), 'owner: is_logistics_owner() is true');

select ok(public.has_logistics_permission('tab:finanzas'),
  'owner: has tab:finanzas without stored rows');

select ok(public.has_logistics_permission('tab:equipo'),
  'owner: has tab:equipo without stored rows');

select is(
  (select count(*)::int from public.logistics_member_permissions),
  1,
  'owner: reads all permission rows'
);

select lives_ok(
  $$select public.set_logistics_permissions('a0000000-0000-0000-0000-000000000002'::uuid, array['tab:viajes'])$$,
  'owner: can set permissions for an employee'
);

select is(
  (select count(*)::int from public.logistics_member_permissions),
  2,
  'owner: sees the newly granted row'
);

select ok(
  exists (
    select 1 from public.list_logistics_team() t
     where t.user_id = 'a0000000-0000-0000-0000-000000000002'
  ),
  'owner: list_logistics_team() includes the employee'
);

select throws_like(
  $$select public.set_logistics_permissions('a0000000-0000-0000-0000-000000000002'::uuid, array['tab:finanzas'])$$,
  '%',
  'owner: cannot grant tab:finanzas (owner-only)'
);

select throws_like(
  $$select public.set_logistics_permissions('a0000000-0000-0000-0000-000000000002'::uuid, array['tab:equipo'])$$,
  '%',
  'owner: cannot grant tab:equipo (owner-only)'
);

select throws_like(
  $$select public.set_logistics_permissions('a0000000-0000-0000-0000-000000000002'::uuid, array['tab:nope'])$$,
  '%',
  'owner: unknown permission keys are rejected'
);

select lives_ok(
  $$select public.set_logistics_permissions('a0000000-0000-0000-0000-000000000002'::uuid, array[]::text[])$$,
  'owner: can revoke all permissions'
);

select is(
  (select count(*)::int from public.logistics_member_permissions
    where user_id = 'a0000000-0000-0000-0000-000000000002'),
  0,
  'owner: revoked employee has no stored permissions'
);

select lives_ok(
  $$select public.set_logistics_permissions('a0000000-0000-0000-0000-000000000002'::uuid, array['tab:viajes'])$$,
  'owner: can grant tab:viajes again'
);

select is(
  (select count(*)::int from public.logistics_expenses),
  1,
  'owner: reads logistics_expenses'
);

select lives_ok(
  $$select * from public.logistics_finance_summary(date '2027-01-01')$$,
  'owner: can call logistics_finance_summary'
);

select lives_ok(
  $$select * from public.logistics_cash_flow(date '2027-01-01', date '2027-01-31')$$,
  'owner: can call logistics_cash_flow'
);

select lives_ok(
  $$select * from public.logistics_trip_margins(date '2027-01-01', date '2027-01-31')$$,
  'owner: can call logistics_trip_margins'
);

reset role;

select cmp_ok(
  (select count(*) from public.audit_log),
  '>',
  current_setting('test.audit_before')::bigint,
  'set_logistics_permissions wrote audit_log rows'
);

-- ===========================================================================
-- Employee A (tab:viajes only)
-- ===========================================================================
select set_config('request.jwt.claims',
  json_build_object('sub', 'a0000000-0000-0000-0000-000000000002', 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-000000000002', true);
set local role authenticated;

select ok(not public.is_logistics_owner(), 'employee A: is not owner');

select ok(public.has_logistics_permission('tab:viajes'), 'employee A: has granted tab:viajes');

select ok(not public.has_logistics_permission('tab:cargas'), 'employee A: lacks tab:cargas');

select ok(not public.has_logistics_permission('tab:finanzas'),
  'employee A: lacks tab:finanzas even with another tab granted');

select ok(not public.has_logistics_permission('tab:equipo'), 'employee A: lacks tab:equipo');

select is(
  (select count(*)::int from public.logistics_member_permissions),
  1,
  'employee A: sees only own permission rows'
);

select throws_like(
  $$insert into public.logistics_member_permissions (user_id, permission, granted_by)
    values ('a0000000-0000-0000-0000-000000000002', 'tab:cargas', 'a0000000-0000-0000-0000-000000000002')$$,
  '%',
  'employee A: cannot insert own permissions'
);

select throws_like(
  $$update public.logistics_member_permissions set permission = 'tab:cargas'$$,
  '%',
  'employee A: cannot update permissions'
);

select throws_like(
  $$delete from public.logistics_member_permissions$$,
  '%',
  'employee A: cannot delete permissions'
);

select throws_like(
  $$select public.set_logistics_permissions('a0000000-0000-0000-0000-000000000002'::uuid, array['tab:cargas'])$$,
  '%',
  'employee A: cannot grant permissions to self via RPC'
);

select throws_like(
  $$select public.set_logistics_permissions('a0000000-0000-0000-0000-000000000003'::uuid, array['tab:cargas'])$$,
  '%',
  'employee A: cannot grant permissions to others via RPC'
);

select throws_like(
  $$select * from public.list_logistics_team()$$,
  '%',
  'employee A: cannot list the team'
);

select is(
  (select count(*)::int from public.logistics_expenses),
  0,
  'employee A: sees no expenses'
);

select throws_like(
  $$insert into public.logistics_expenses (category, amount, "date") values ('fuel', 100, date '2027-01-20')$$,
  '%',
  'employee A: cannot insert expenses'
);

select is(
  (select count(*)::int from public.logistics_budgets),
  0,
  'employee A: sees no budgets'
);

select throws_like(
  $$select * from public.logistics_finance_summary(date '2027-01-01')$$,
  '%',
  'employee A: finance summary denied'
);

select throws_like(
  $$select * from public.logistics_cash_flow(date '2027-01-01', date '2027-01-31')$$,
  '%',
  'employee A: cash flow denied'
);

select throws_like(
  $$select * from public.logistics_trip_margins(date '2027-01-01', date '2027-01-31')$$,
  '%',
  'employee A: trip margins denied'
);

select is(
  (select count(*)::int from public.loads),
  0,
  'employee A: cargas data hidden without tab:cargas'
);

-- ===========================================================================
-- Employee B (tab:cargas only)
-- ===========================================================================
reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', 'a0000000-0000-0000-0000-000000000003', 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-000000000003', true);
set local role authenticated;

select ok(not public.is_logistics_owner(), 'employee B: is not owner');

select ok(public.has_logistics_permission('tab:cargas'), 'employee B: has granted tab:cargas');

select ok(not public.has_logistics_permission('tab:finanzas'), 'employee B: lacks tab:finanzas');

select throws_like(
  $$select * from public.logistics_finance_summary(date '2027-01-01')$$,
  '%',
  'employee B: finance summary denied despite other grants'
);

select is(
  (select count(*)::int from public.logistics_expenses),
  0,
  'employee B: sees no expenses'
);

select is(
  (select count(*)::int from public.trips),
  0,
  'employee B: viajes data hidden without tab:viajes'
);

select is(
  (select count(*)::int from public.logistics_member_permissions
    where user_id = 'a0000000-0000-0000-0000-000000000002'),
  0,
  'employee B: cannot read permissions of other members'
);

select throws_like(
  $$select public.set_logistics_permissions('a0000000-0000-0000-0000-000000000003'::uuid, array['tab:finanzas'])$$,
  '%',
  'employee B: cannot self-grant finance'
);

reset role;

select * from finish();

rollback;