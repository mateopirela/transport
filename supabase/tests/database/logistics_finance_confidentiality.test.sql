-- pgTAP: confidencialidad de márgenes y RLS de finanzas de Logística.
-- Cubre: load_pricing_internal, logistics_expenses, logistics_recurring_costs,
-- logistics_budgets, logistics_budget_lines, permiso `finance`,
-- límites de margen en cotización y motivo obligatorio al cancelar.
begin;

create extension if not exists pgtap with schema extensions;

select plan(37);

-- ---------------------------------------------------------------------------
-- Helper (solo vive dentro de esta transacción): cuenta las filas visibles de
-- una tabla para el rol actual. Si el rol no tiene privilegio, devuelve 0.
-- ---------------------------------------------------------------------------
create function public.tmp_visible_rows(p_table text)
returns bigint
language plpgsql
security invoker
as $$
declare
  v_count bigint;
begin
  execute format('select count(*) from public.%I', p_table) into v_count;
  return v_count;
exception
  when insufficient_privilege then
    return 0;
end;
$$;

grant execute on function public.tmp_visible_rows(text) to public;

-- ---------------------------------------------------------------------------
-- Datos de prueba (como postgres, sin RLS)
-- ---------------------------------------------------------------------------
-- Usuarios
insert into auth.users (id, email, aud, role, instance_id)
values
  ('00000000-0000-0000-0000-0000000000a1', 'primary@logistics.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000a2', 'finance@logistics.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000a3', 'nofinance@logistics.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000b1', 'client@shipper.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000c1', 'carrier@fleet.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');

-- Perfiles
update public.profiles set role = 'logistics' where id in (
  '00000000-0000-0000-0000-0000000000a1',
  '00000000-0000-0000-0000-0000000000a2',
  '00000000-0000-0000-0000-0000000000a3'
);
update public.profiles set role = 'client' where id = '00000000-0000-0000-0000-0000000000b1';
update public.profiles set role = 'carrier' where id = '00000000-0000-0000-0000-0000000000c1';

-- Equipo de Logística
insert into public.logistics_staff (profile_id, is_primary, active, permissions)
values
  ('00000000-0000-0000-0000-0000000000a1', true, true,
    '{"loads": true, "trips": true, "directory": true, "finance": true, "team": true}'::jsonb),
  ('00000000-0000-0000-0000-0000000000a2', false, true,
    '{"loads": true, "trips": true, "directory": false, "finance": true, "team": false}'::jsonb),
  ('00000000-0000-0000-0000-0000000000a3', false, true,
    '{"loads": true, "trips": true, "directory": false, "finance": false, "team": false}'::jsonb);

-- Límite de modificación de margen del empleado con finanzas: 5 %
update public.logistics_staff
   set margin_change_limit_pct = 5
 where profile_id = '00000000-0000-0000-0000-0000000000a2';

-- Carga de prueba (cliente b1) y su precio interno
insert into public.loads (id, client_id, status, origin_city, destination_city)
values ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-0000000000b1',
        'pending_quote', 'Monterrey', 'Guadalajara'),
       ('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-0000000000b1',
        'pending_quote', 'Monterrey', 'Guadalajara');

insert into public.load_pricing_internal (load_id, client_price_cents, carrier_rate_cents, margin_cents)
values ('00000000-0000-0000-0000-00000000f001', 1000000, 800000, 200000);

-- Finanzas
insert into public.logistics_expenses (id, expense_type, amount_cents, month, created_by)
values ('00000000-0000-0000-0000-00000000e001', 'payroll', 5000000, date '2027-01-01',
        '00000000-0000-0000-0000-0000000000a1');

insert into public.logistics_recurring_costs (id, expense_type, amount_cents, created_by)
values ('00000000-0000-0000-0000-00000000e101', 'rent', 1500000,
        '00000000-0000-0000-0000-0000000000a1');

insert into public.logistics_budgets (id, month, created_by)
values ('00000000-0000-0000-0000-00000000e201', date '2027-01-01',
        '00000000-0000-0000-0000-0000000000a1');

insert into public.logistics_budget_lines (budget_id, expense_type, amount_cents)
values ('00000000-0000-0000-0000-00000000e201', 'payroll', 5500000);

-- ---------------------------------------------------------------------------
-- A. Las tablas existen
-- ---------------------------------------------------------------------------
select has_table('public', 'load_pricing_internal', 'load_pricing_internal exists');
select has_table('public', 'logistics_expenses', 'logistics_expenses exists');
select has_table('public', 'logistics_recurring_costs', 'logistics_recurring_costs exists');
select has_table('public', 'logistics_budgets', 'logistics_budgets exists');
select has_table('public', 'logistics_budget_lines', 'logistics_budget_lines exists');

-- ---------------------------------------------------------------------------
-- B. RLS habilitada
-- ---------------------------------------------------------------------------
select ok(
  (select relrowsecurity from pg_class where oid = 'public.load_pricing_internal'::regclass),
  'RLS enabled on load_pricing_internal');
select ok(
  (select relrowsecurity from pg_class where oid = 'public.logistics_expenses'::regclass),
  'RLS enabled on logistics_expenses');
select ok(
  (select relrowsecurity from pg_class where oid = 'public.logistics_recurring_costs'::regclass),
  'RLS enabled on logistics_recurring_costs');
select ok(
  (select relrowsecurity from pg_class where oid = 'public.logistics_budgets'::regclass),
  'RLS enabled on logistics_budgets');
select ok(
  (select relrowsecurity from pg_class where oid = 'public.logistics_budget_lines'::regclass),
  'RLS enabled on logistics_budget_lines');

-- ---------------------------------------------------------------------------
-- C. Cliente: no ve márgenes ni finanzas
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000b1', 'role', 'authenticated')::text, true);
set local role authenticated;

select is(public.tmp_visible_rows('load_pricing_internal'), 0::bigint,
  'client cannot read load_pricing_internal');
select is(public.tmp_visible_rows('logistics_expenses'), 0::bigint,
  'client cannot read logistics_expenses');
select is(public.tmp_visible_rows('logistics_recurring_costs'), 0::bigint,
  'client cannot read logistics_recurring_costs');
select is(public.tmp_visible_rows('logistics_budgets'), 0::bigint,
  'client cannot read logistics_budgets');
select is(public.tmp_visible_rows('logistics_budget_lines'), 0::bigint,
  'client cannot read logistics_budget_lines');

-- D (parte 1). Cliente no puede escribir finanzas
select throws_ok(
  $$insert into public.logistics_expenses (expense_type, amount_cents, month)
    values ('payroll', 100, date '2027-01-01')$$,
  '42501');

reset role;

-- ---------------------------------------------------------------------------
-- C. Transportista: no ve márgenes ni finanzas
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000c1', 'role', 'authenticated')::text, true);
set local role authenticated;

select is(public.tmp_visible_rows('load_pricing_internal'), 0::bigint,
  'carrier cannot read load_pricing_internal');
select is(public.tmp_visible_rows('logistics_expenses'), 0::bigint,
  'carrier cannot read logistics_expenses');
select is(public.tmp_visible_rows('logistics_recurring_costs'), 0::bigint,
  'carrier cannot read logistics_recurring_costs');
select is(public.tmp_visible_rows('logistics_budgets'), 0::bigint,
  'carrier cannot read logistics_budgets');
select is(public.tmp_visible_rows('logistics_budget_lines'), 0::bigint,
  'carrier cannot read logistics_budget_lines');

-- D (parte 2)
select throws_ok(
  $$insert into public.logistics_expenses (expense_type, amount_cents, month)
    values ('payroll', 100, date '2027-01-01')$$,
  '42501');

reset role;

-- ---------------------------------------------------------------------------
-- E. Empleado de Logística sin permiso `finance`
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000a3', 'role', 'authenticated')::text, true);
set local role authenticated;

select is(public.tmp_visible_rows('logistics_expenses'), 0::bigint,
  'employee without finance permission cannot read expenses');
select is(public.tmp_visible_rows('load_pricing_internal'), 0::bigint,
  'employee without finance permission cannot read load_pricing_internal');
select throws_ok(
  $$insert into public.logistics_expenses (expense_type, amount_cents, month)
    values ('payroll', 100, date '2027-01-01')$$,
  '42501');

reset role;

-- ---------------------------------------------------------------------------
-- F. Empleado con permiso `finance`
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000a2', 'role', 'authenticated')::text, true);
set local role authenticated;

select is(public.tmp_visible_rows('logistics_expenses'), 1::bigint,
  'employee with finance permission reads expenses');
select is(public.tmp_visible_rows('load_pricing_internal'), 1::bigint,
  'employee with finance permission reads load_pricing_internal');

-- G. has_logistics_permission
select ok(public.has_logistics_permission('finance'),
  'finance employee has finance permission');
select ok(not public.has_logistics_permission('team'),
  'finance employee lacks team permission');

-- I. Límites de margen en cotización (empleado con límite de 5 %)
-- Precio previo 1,000,000 / tarifa 800,000 (margen 200,000). Un cambio a margen
-- de 600,000 (+200 %) excede el límite.
select throws_ok(
  $$select public.quote_load(
      '00000000-0000-0000-0000-00000000f001'::uuid, 1400000, 800000)$$);

-- Cotización de la otra carga sin margen previo, dentro del límite permitido.
select lives_ok(
  $$select public.quote_load(
      '00000000-0000-0000-0000-00000000f002'::uuid, 1000000, 800000)$$,
  'quote within margin limit succeeds');

reset role;

-- G (continuación). Empleado sin finance y perfil principal
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000a3', 'role', 'authenticated')::text, true);
set local role authenticated;

select ok(not public.has_logistics_permission('finance'),
  'employee without finance lacks finance permission');

reset role;

select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
set local role authenticated;

select ok(public.has_logistics_permission('team'),
  'primary profile has team permission');

-- ---------------------------------------------------------------------------
-- H. Motivo obligatorio al cancelar (perfil principal)
-- ---------------------------------------------------------------------------
select throws_ok(
  $$select public.cancel_load('00000000-0000-0000-0000-00000000f001'::uuid, '   ')$$);

select throws_ok(
  $$select public.cancel_load('00000000-0000-0000-0000-00000000f001'::uuid, null)$$);

select lives_ok(
  $$select public.cancel_load('00000000-0000-0000-0000-00000000f001'::uuid, 'Cliente canceló el pedido')$$,
  'cancel with a reason succeeds');

reset role;

select is(
  (select count(*)::int from public.logistics_action_log
    where actor_id = '00000000-0000-0000-0000-0000000000a1'
      and entity_id = '00000000-0000-0000-0000-00000000f001'
      and action like '%cancel%'),
  1,
  'cancellation is recorded in logistics_action_log with the actor');

select * from finish();

rollback;