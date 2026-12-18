-- pgTAP: permisos de Logística (RLS + RPC).
-- Cubre: solo el JP asigna permisos, un empleado no puede darse permisos ni
-- leer/escribir finanzas, y un usuario desactivado pierde el acceso de inmediato.
begin;

select plan(38);

-- ---------------------------------------------------------------------------
-- Estructura
-- ---------------------------------------------------------------------------
select has_table('public', 'logistics_staff_permissions', 'logistics_staff_permissions exists');

select ok(
  (select relrowsecurity from pg_class where oid = 'public.logistics_staff_permissions'::regclass),
  'RLS is enabled on logistics_staff_permissions'
);

select has_function('public', 'is_logistics_lead', 'is_logistics_lead() exists');
select has_function('public', 'has_logistics_permission', array['text'], 'has_logistics_permission(text) exists');
select has_function('public', 'set_logistics_permissions', 'set_logistics_permissions exists');
select has_function('public', 'deactivate_logistics_staff', 'deactivate_logistics_staff exists');
select has_function('public', 'reactivate_logistics_staff', 'reactivate_logistics_staff exists');

-- ---------------------------------------------------------------------------
-- Fixtures (como superusuario)
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, aud, role)
values
  ('00000000-0000-0000-0000-0000000000a1', 'jp@example.test', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000b1', 'emp1@example.test', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000b2', 'emp2@example.test', 'authenticated', 'authenticated')
on conflict (id) do nothing;

insert into public.profiles (id, role, logistics_role, is_active)
values
  ('00000000-0000-0000-0000-0000000000a1', 'logistics', 'lead', true),
  ('00000000-0000-0000-0000-0000000000b1', 'logistics', 'employee', true),
  ('00000000-0000-0000-0000-0000000000b2', 'logistics', 'employee', true)
on conflict (id) do update
  set role = excluded.role,
      logistics_role = excluded.logistics_role,
      is_active = excluded.is_active;

-- ---------------------------------------------------------------------------
-- JP: asigna permisos
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);

select ok(public.is_logistics_lead(), 'lead is recognized as logistics lead');

select lives_ok(
  $$select public.set_logistics_permissions(
      '00000000-0000-0000-0000-0000000000b1'::uuid,
      '[{"tab":"cargas","feature":"loads.view"}]'::jsonb)$$,
  'lead can set permissions for employee 1'
);

select lives_ok(
  $$select public.set_logistics_permissions(
      '00000000-0000-0000-0000-0000000000b2'::uuid,
      '[{"tab":"cargas","feature":"loads.view"}]'::jsonb)$$,
  'lead can set permissions for employee 2'
);

reset role;

-- ---------------------------------------------------------------------------
-- Empleado 1: no puede darse permisos ni acceder a finanzas
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);

select ok(not public.is_logistics_lead(), 'employee is not a logistics lead');
select ok(public.has_logistics_permission('loads.view'), 'employee has the granted feature');
select ok(not public.has_logistics_permission('payments.authorize'), 'employee lacks features not granted');

select is(
  (select count(*)::int from public.logistics_staff_permissions),
  1,
  'employee only sees their own permission rows'
);

select throws_ok(
  $$insert into public.logistics_staff_permissions (user_id, tab, feature)
    values ('00000000-0000-0000-0000-0000000000b1', 'finanzas', 'payments.authorize')$$,
  '42501',
  null,
  'employee cannot insert permissions directly'
);

select throws_ok(
  $$select public.set_logistics_permissions(
      '00000000-0000-0000-0000-0000000000b1'::uuid,
      '[{"tab":"cargas","feature":"loads.view"},{"tab":"viajes","feature":"trips.view"}]'::jsonb)$$,
  '42501',
  null,
  'employee cannot grant themselves permissions'
);

select throws_ok(
  $$select public.set_logistics_permissions(
      '00000000-0000-0000-0000-0000000000b2'::uuid,
      '[{"tab":"cargas","feature":"loads.view"}]'::jsonb)$$,
  '42501',
  null,
  'employee cannot set permissions for other employees'
);

select throws_ok(
  $$select public.authorize_payment('00000000-0000-0000-0000-000000000999'::uuid)$$,
  '42501',
  null,
  'employee cannot authorize payments'
);

select throws_ok(
  $$insert into public.margin_settings default values$$,
  '42501',
  null,
  'employee cannot write margin settings'
);

select throws_ok(
  $$select public.deactivate_logistics_staff('00000000-0000-0000-0000-0000000000b2'::uuid)$$,
  '42501',
  null,
  'employee cannot deactivate other staff'
);

reset role;

-- ---------------------------------------------------------------------------
-- JP: funciones exclusivas no se pueden delegar
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);

select throws_ok(
  $$select public.set_logistics_permissions(
      '00000000-0000-0000-0000-0000000000b1'::uuid,
      '[{"tab":"cargas","feature":"payments.authorize"}]'::jsonb)$$,
  'lead-only feature cannot be granted to an employee'
);

select throws_ok(
  $$select public.set_logistics_permissions(
      '00000000-0000-0000-0000-0000000000b1'::uuid,
      '[{"tab":"finanzas","feature":"loads.view"}]'::jsonb)$$,
  'lead-only tab cannot be granted to an employee'
);

-- ---------------------------------------------------------------------------
-- Desactivación inmediata
-- ---------------------------------------------------------------------------
select lives_ok(
  $$select public.deactivate_logistics_staff('00000000-0000-0000-0000-0000000000b1'::uuid)$$,
  'lead can deactivate employee 1'
);

reset role;

select is(
  (select count(*)::int from public.logistics_staff_permissions
    where user_id = '00000000-0000-0000-0000-0000000000b1'),
  0,
  'deactivation removes the employee permissions'
);

select is(
  (select is_active from public.profiles where id = '00000000-0000-0000-0000-0000000000b1'),
  false,
  'deactivation marks the account inactive'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);

select ok(not public.has_logistics_permission('loads.view'), 'deactivated user has no permissions');
select ok(not public.is_logistics_lead(), 'deactivated user is not a lead');
select is(
  (select count(*)::int from public.logistics_staff_permissions),
  0,
  'deactivated user sees no permission rows'
);

reset role;

-- El otro empleado no se ve afectado
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);

select ok(public.has_logistics_permission('loads.view'), 'other employees keep their permissions');

reset role;

-- ---------------------------------------------------------------------------
-- Reactivación: no restaura permisos
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);

select lives_ok(
  $$select public.reactivate_logistics_staff('00000000-0000-0000-0000-0000000000b1'::uuid)$$,
  'lead can reactivate employee 1'
);

reset role;

select is(
  (select is_active from public.profiles where id = '00000000-0000-0000-0000-0000000000b1'),
  true,
  'reactivation marks the account active'
);

select is(
  (select count(*)::int from public.logistics_staff_permissions
    where user_id = '00000000-0000-0000-0000-0000000000b1'),
  0,
  'reactivation does not restore permissions'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);

select ok(not public.has_logistics_permission('loads.view'), 'reactivated user starts without permissions');

reset role;

-- El JP vuelve a asignar permisos
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);

select lives_ok(
  $$select public.set_logistics_permissions(
      '00000000-0000-0000-0000-0000000000b1'::uuid,
      '[{"tab":"cargas","feature":"loads.view"}]'::jsonb)$$,
  'lead can grant permissions again after reactivation'
);

reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);

select ok(public.has_logistics_permission('loads.view'), 'employee has permissions again after re-grant');

reset role;

-- ---------------------------------------------------------------------------
-- JP desactivado pierde el acceso de inmediato
-- ---------------------------------------------------------------------------
update public.profiles set is_active = false
 where id = '00000000-0000-0000-0000-0000000000a1';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);

select ok(not public.is_logistics_lead(), 'deactivated lead is no longer a lead');

select throws_ok(
  $$select public.set_logistics_permissions(
      '00000000-0000-0000-0000-0000000000b2'::uuid,
      '[{"tab":"cargas","feature":"loads.view"}]'::jsonb)$$,
  '42501',
  null,
  'deactivated lead cannot set permissions'
);

reset role;

-- ---------------------------------------------------------------------------
-- Anónimo
-- ---------------------------------------------------------------------------
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select set_config('request.jwt.claim.sub', '', true);

select throws_ok(
  $$select count(*) from public.logistics_staff_permissions$$,
  '42501',
  null,
  'anon cannot read logistics permissions'
);

reset role;

select * from finish();

rollback;