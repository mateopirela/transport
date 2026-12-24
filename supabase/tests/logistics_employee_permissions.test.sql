-- pgTAP: permisos granulares de empleados de Logística.
-- Un empleado con permisos parciales solo accede a lo concedido (SELECT y RPC),
-- revocar corta el acceso de inmediato y nadie puede darse permisos a sí mismo.
--
-- Supuestos sobre el esquema (migraciones 20270201000000 y 20270201000100):
--   * profiles(id, role, full_name) con roles 'logistics_owner', 'logistics_employee', 'client'.
--   * logistics_employee_permissions(employee_id, permission_key).
--   * has_logistics_permission(p_key text) -> boolean (el dueño siempre true).
--   * set_employee_permissions(p_employee_id uuid, p_permissions text[]) con auditoría en audit_log.
--   * finance_budgets(period_start, category, amount, created_by) con RLS por permiso 'finance.view'.
--   * set_finance_budget(p_period date, p_category text, p_amount numeric) exige 'finance.register'.

begin;

select plan(24);

-- Helpers temporales -------------------------------------------------------

create or replace function pg_temp.act_as(p_uid uuid)
returns void
language plpgsql
as $$
begin
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', p_uid::text, 'role', 'authenticated')::text,
    true
  );
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
end;
$$;

-- Devuelve true si la sentencia lanza cualquier error (RLS, permiso, validación).
create or replace function pg_temp.fails(p_sql text)
returns boolean
language plpgsql
as $$
begin
  execute p_sql;
  return false;
exception
  when others then
    return true;
end;
$$;

-- Datos semilla (como superusuario) -----------------------------------------

insert into auth.users (id, email, raw_user_meta_data)
values
  ('a0000000-0000-0000-0000-000000000001', 'jp-owner@example.test', '{"role":"logistics_owner","full_name":"JP Owner"}'),
  ('a0000000-0000-0000-0000-000000000002', 'emp-one@example.test', '{"role":"logistics_employee","full_name":"Empleado Uno"}'),
  ('a0000000-0000-0000-0000-000000000003', 'emp-two@example.test', '{"role":"logistics_employee","full_name":"Empleado Dos"}'),
  ('a0000000-0000-0000-0000-000000000004', 'client@example.test', '{"role":"client","full_name":"Cliente"}')
on conflict (id) do nothing;

insert into public.profiles (id, role, full_name)
values
  ('a0000000-0000-0000-0000-000000000001', 'logistics_owner', 'JP Owner'),
  ('a0000000-0000-0000-0000-000000000002', 'logistics_employee', 'Empleado Uno'),
  ('a0000000-0000-0000-0000-000000000003', 'logistics_employee', 'Empleado Dos'),
  ('a0000000-0000-0000-0000-000000000004', 'client', 'Cliente')
on conflict (id) do update set role = excluded.role;

insert into public.finance_budgets (period_start, category, amount, created_by)
values ('2027-02-01', 'combustible', 10000, 'a0000000-0000-0000-0000-000000000001');

-- Estructura -----------------------------------------------------------------

select has_function('public', 'has_logistics_permission', array['text'], 'existe has_logistics_permission(text)');
select has_function('public', 'set_employee_permissions', 'existe set_employee_permissions');
select ok(
  (select relrowsecurity from pg_class where oid = 'public.logistics_employee_permissions'::regclass),
  'RLS activa en logistics_employee_permissions'
);

-- Dueño JP concede permisos -------------------------------------------------

set local role authenticated;
select pg_temp.act_as('a0000000-0000-0000-0000-000000000001');

select lives_ok(
  $$select public.set_employee_permissions(
      'a0000000-0000-0000-0000-000000000002'::uuid,
      array['finance.view','directory.view'])$$,
  'el dueño concede permisos parciales al empleado uno'
);

select public.set_employee_permissions(
  'a0000000-0000-0000-0000-000000000003'::uuid,
  array['directory.view']
);

select is(
  (select count(*)::int from public.logistics_employee_permissions
    where employee_id = 'a0000000-0000-0000-0000-000000000002'),
  2,
  'el empleado uno quedó con exactamente 2 permisos'
);

select ok(
  pg_temp.fails($$select public.set_employee_permissions(
      'a0000000-0000-0000-0000-000000000002'::uuid,
      array['clave.inexistente'])$$),
  'se rechazan claves de permiso desconocidas'
);

select ok(
  public.has_logistics_permission('finance.register')
    and public.has_logistics_permission('team.manage'),
  'el dueño JP satisface cualquier permiso'
);

-- Empleado uno: solo finanzas (ver) y directorio ------------------------------

select pg_temp.act_as('a0000000-0000-0000-0000-000000000002');

select ok(public.has_logistics_permission('finance.view'), 'empleado uno: tiene finance.view');
select ok(not public.has_logistics_permission('finance.register'), 'empleado uno: no tiene finance.register');

select is(
  (select count(*)::int from public.logistics_employee_permissions
    where employee_id = 'a0000000-0000-0000-0000-000000000002'),
  2,
  'empleado uno: ve sus propios permisos'
);

select is(
  (select count(*)::int from public.logistics_employee_permissions
    where employee_id = 'a0000000-0000-0000-0000-000000000003'),
  0,
  'empleado uno: no ve los permisos de otro empleado'
);

select is(
  (select count(*)::int from public.finance_budgets),
  1,
  'empleado uno: lee presupuestos por tener finance.view'
);

select ok(
  pg_temp.fails($$select public.set_employee_permissions(
      'a0000000-0000-0000-0000-000000000002'::uuid,
      array['finance.view','finance.register','team.manage'])$$),
  'un empleado no puede darse permisos a sí mismo'
);

select ok(
  pg_temp.fails($$insert into public.logistics_employee_permissions (employee_id, permission_key)
      values ('a0000000-0000-0000-0000-000000000002', 'finance.register')$$),
  'un empleado no puede escribir directo en la tabla de permisos'
);

select ok(
  pg_temp.fails($$select public.set_finance_budget('2027-03-01'::date, 'peajes', 500::numeric)$$),
  'empleado uno: sin finance.register la RPC de presupuestos se rechaza'
);

select ok(
  pg_temp.fails($$select public.set_employee_permissions(
      'a0000000-0000-0000-0000-000000000003'::uuid,
      array['finance.view'])$$),
  'un empleado no puede conceder permisos a otro empleado'
);

-- Empleado dos: solo directorio -------------------------------------------------

select pg_temp.act_as('a0000000-0000-0000-0000-000000000003');

select is(
  (select count(*)::int from public.finance_budgets),
  0,
  'empleado dos: sin finance.view no lee presupuestos'
);

select ok(public.has_logistics_permission('directory.view'), 'empleado dos: tiene directory.view');

-- Concesión adicional y revocación inmediata -------------------------------------

select pg_temp.act_as('a0000000-0000-0000-0000-000000000001');

select lives_ok(
  $$select public.set_employee_permissions(
      'a0000000-0000-0000-0000-000000000002'::uuid,
      array['finance.view','finance.register','directory.view'])$$,
  'el dueño amplía los permisos del empleado uno'
);

select public.set_employee_permissions(
  'a0000000-0000-0000-0000-000000000002'::uuid,
  array['directory.view']
);

select pg_temp.act_as('a0000000-0000-0000-0000-000000000002');

select ok(
  not public.has_logistics_permission('finance.view'),
  'tras revocar, empleado uno pierde finance.view de inmediato'
);

select is(
  (select count(*)::int from public.finance_budgets),
  0,
  'tras revocar, empleado uno ya no lee presupuestos'
);

select ok(
  public.has_logistics_permission('directory.view'),
  'tras revocar, empleado uno conserva directory.view'
);

-- Auditoría ----------------------------------------------------------------------

reset role;

select cmp_ok(
  (select count(*)::int from public.audit_log where action = 'set_employee_permissions'),
  '>=',
  3,
  'cada cambio de permisos queda auditado'
);

-- Cliente ------------------------------------------------------------------------

set local role authenticated;
select pg_temp.act_as('a0000000-0000-0000-0000-000000000004');

select ok(
  pg_temp.fails($$select public.set_employee_permissions(
      'a0000000-0000-0000-0000-000000000002'::uuid,
      array['finance.view'])$$),
  'un cliente no puede ejecutar set_employee_permissions'
);

reset role;

select * from finish();

rollback;