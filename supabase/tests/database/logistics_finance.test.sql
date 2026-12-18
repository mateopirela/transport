-- pgTAP: finanzas, margen mínimo, cierre de viaje, reportes y camiones disponibles de Logística.
-- Supuestos de esquema: profiles(id, role, active), trips, loads, offers, payables,
-- margin_settings, margin_override_requests, trip_costs, trip_closures,
-- logistics_staff_permissions, y las RPC definidas en las migraciones 20261101090000..20261101095000.

begin;

select plan(28);

-- ---------------------------------------------------------------------------
-- Fixtures (como superusuario)
-- ---------------------------------------------------------------------------

insert into auth.users (id, aud, role, email)
values
  ('00000000-0000-0000-0000-0000000000a1', 'authenticated', 'authenticated', 'jp@example.test'),
  ('00000000-0000-0000-0000-0000000000a2', 'authenticated', 'authenticated', 'staff@example.test'),
  ('00000000-0000-0000-0000-0000000000a3', 'authenticated', 'authenticated', 'cargas@example.test'),
  ('00000000-0000-0000-0000-0000000000b1', 'authenticated', 'authenticated', 'shipper@example.test'),
  ('00000000-0000-0000-0000-0000000000b2', 'authenticated', 'authenticated', 'carrier@example.test');

insert into public.profiles (id, role, active)
values
  ('00000000-0000-0000-0000-0000000000a1', 'logistics_lead', true),
  ('00000000-0000-0000-0000-0000000000a2', 'logistics_staff', true),
  ('00000000-0000-0000-0000-0000000000a3', 'logistics_staff', true),
  ('00000000-0000-0000-0000-0000000000b1', 'shipper', true),
  ('00000000-0000-0000-0000-0000000000b2', 'carrier', true);

-- El JP concede permisos de lectura de reportes y de cargas solo al empleado "cargas".
insert into public.logistics_staff_permissions (user_id, tab, feature, granted_by)
values
  ('00000000-0000-0000-0000-0000000000a3', 'cargas', 'loads.manage', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000a3', 'cargas', 'trucks.view_available', '00000000-0000-0000-0000-0000000000a1');

-- Margen mínimo global: 10 %.
insert into public.margin_settings (id, min_margin_percent, client_id, route_key)
values ('00000000-0000-0000-0000-00000000c001', 10, null, null);

-- Carga y oferta: cliente paga 10 000.00, transportista cobra 9 500.00 (margen 5 % < 10 %).
insert into public.loads (id, shipper_id, status, price_cents)
values ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000b1', 'posted', 1000000);

insert into public.offers (id, load_id, carrier_id, amount_cents, status)
values ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-00000000d001',
        '00000000-0000-0000-0000-0000000000b2', 950000, 'pending');

-- Segunda carga/oferta con buen margen (20 %).
insert into public.loads (id, shipper_id, status, price_cents)
values ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-0000000000b1', 'posted', 1000000);

insert into public.offers (id, load_id, carrier_id, amount_cents, status)
values ('00000000-0000-0000-0000-00000000e002', '00000000-0000-0000-0000-00000000d002',
        '00000000-0000-0000-0000-0000000000b2', 800000, 'pending');

-- Tercera carga/oferta bajo el margen, aceptada por el JP sin override.
insert into public.loads (id, shipper_id, status, price_cents)
values ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-0000000000b1', 'posted', 1000000);

insert into public.offers (id, load_id, carrier_id, amount_cents, status)
values ('00000000-0000-0000-0000-00000000e003', '00000000-0000-0000-0000-00000000d003',
        '00000000-0000-0000-0000-0000000000b2', 970000, 'pending');

-- Viajes: uno incompleto y uno completo.
insert into public.trips (id, load_id, carrier_id, status)
values
  ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000d001',
   '00000000-0000-0000-0000-0000000000b2', 'delivered'),
  ('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-00000000d002',
   '00000000-0000-0000-0000-0000000000b2', 'delivered'),
  ('00000000-0000-0000-0000-00000000f003', '00000000-0000-0000-0000-00000000d003',
   '00000000-0000-0000-0000-0000000000b2', 'in_transit');

-- Pago pendiente de autorizar.
insert into public.payables (id, trip_id, carrier_id, amount_cents, due_date, status)
values ('00000000-0000-0000-0000-00000000aa01', '00000000-0000-0000-0000-00000000f002',
        '00000000-0000-0000-0000-0000000000b2', 800000, current_date + 5, 'pending');

-- Segundo pago, para probar el rechazo con el empleado.
insert into public.payables (id, trip_id, carrier_id, amount_cents, due_date, status)
values ('00000000-0000-0000-0000-00000000aa02', '00000000-0000-0000-0000-00000000f001',
        '00000000-0000-0000-0000-0000000000b2', 950000, current_date - 3, 'pending');

-- Camiones: uno disponible y uno no disponible.
insert into public.trucks (id, carrier_id, plate, available)
values
  ('00000000-0000-0000-0000-00000000ba01', '00000000-0000-0000-0000-0000000000b2', 'AAA-001', true),
  ('00000000-0000-0000-0000-00000000ba02', '00000000-0000-0000-0000-0000000000b2', 'BBB-002', false);

-- ---------------------------------------------------------------------------
-- Helpers de simulación de sesión
-- ---------------------------------------------------------------------------

create or replace function pg_temp.act_as(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_user::text, true);
end;
$$;

grant execute on function pg_temp.act_as(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Estructura
-- ---------------------------------------------------------------------------

select has_table('public', 'margin_settings', 'margin_settings existe');
select has_table('public', 'margin_override_requests', 'margin_override_requests existe');
select has_table('public', 'trip_costs', 'trip_costs existe');
select has_function('public', 'authorize_payment', 'authorize_payment existe');
select has_function('public', 'close_trip', 'close_trip existe');

select ok(
  (select relrowsecurity from pg_class where oid = 'public.payables'::regclass),
  'RLS activo en payables'
);

-- ---------------------------------------------------------------------------
-- Empleado sin permisos de finanzas
-- ---------------------------------------------------------------------------

set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a2');

select is(public.is_logistics_lead(), false, 'un empleado no es JP');

select is(
  (select count(*)::int from public.payables),
  0,
  'un empleado no ve pagos (finanzas completas solo JP)'
);

select throws_ok(
  $$select public.authorize_payment('00000000-0000-0000-0000-00000000aa01')$$,
  '42501',
  null,
  'un empleado no puede autorizar pagos'
);

select throws_ok(
  $$update public.margin_settings set min_margin_percent = 0$$,
  null,
  null,
  'un empleado no puede modificar el margen mínimo directamente'
) ;

-- ---------------------------------------------------------------------------
-- Margen mínimo: aceptación de ofertas
-- ---------------------------------------------------------------------------

select throws_ok(
  $$select public.accept_offer('00000000-0000-0000-0000-00000000e001')$$,
  null,
  null,
  'aceptar una oferta bajo el margen mínimo sin override es rechazado'
);

select lives_ok(
  $$select public.request_margin_override('00000000-0000-0000-0000-00000000e001', 'Cliente estratégico')$$,
  'el empleado puede solicitar autorización de margen'
);

select throws_ok(
  $$select public.accept_offer('00000000-0000-0000-0000-00000000e001')$$,
  null,
  null,
  'una solicitud pendiente no habilita la aceptación'
);

select throws_ok(
  $$select public.resolve_margin_override(
      (select id from public.margin_override_requests
        where offer_id = '00000000-0000-0000-0000-00000000e001' limit 1),
      true)$$,
  '42501',
  null,
  'un empleado no puede resolver solicitudes de override'
);

-- Oferta con margen suficiente: pasa sin override.
select lives_ok(
  $$select public.accept_offer('00000000-0000-0000-0000-00000000e002')$$,
  'una oferta con margen suficiente se acepta sin override'
);

-- ---------------------------------------------------------------------------
-- JP: finanzas, override, pagos
-- ---------------------------------------------------------------------------

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');

select is(public.is_logistics_lead(), true, 'el JP es JP');

select cmp_ok(
  (select count(*)::int from public.payables),
  '>=',
  2,
  'el JP ve todas las cuentas por pagar'
);

select lives_ok(
  $$select public.resolve_margin_override(
      (select id from public.margin_override_requests
        where offer_id = '00000000-0000-0000-0000-00000000e001' limit 1),
      true)$$,
  'el JP aprueba la solicitud de override'
);

select lives_ok(
  $$select public.accept_offer('00000000-0000-0000-0000-00000000e001')$$,
  'con override aprobado la oferta se acepta'
);

select lives_ok(
  $$select public.accept_offer('00000000-0000-0000-0000-00000000e003')$$,
  'el JP no necesita override para aceptar bajo el margen'
);

select lives_ok(
  $$select public.authorize_payment('00000000-0000-0000-0000-00000000aa01')$$,
  'el JP autoriza un pago'
);

select is(
  (select status::text from public.payables where id = '00000000-0000-0000-0000-00000000aa01'),
  'authorized',
  'el pago queda autorizado'
);

-- ---------------------------------------------------------------------------
-- Cierre de viaje
-- ---------------------------------------------------------------------------

-- Viaje f001 sin costos ni documentos: devuelve faltantes y no cierra.
select is(
  (select (public.close_trip('00000000-0000-0000-0000-00000000f001')->>'closed')::boolean),
  false,
  'close_trip con faltantes no cierra el viaje'
);

select ok(
  jsonb_array_length(public.close_trip('00000000-0000-0000-0000-00000000f001')->'missing') > 0,
  'close_trip devuelve la lista de faltantes'
);

-- Viaje f003 no está entregado: no se puede cerrar.
select is(
  (select (public.close_trip('00000000-0000-0000-0000-00000000f003')->>'closed')::boolean),
  false,
  'un viaje no entregado no se cierra'
);

-- Completar f002: costos finales, documentos y evidencias (como superusuario para fixtures).
reset role;

insert into public.trip_costs (trip_id, concept, amount_cents)
values ('00000000-0000-0000-0000-00000000f002', 'freight', 800000);

insert into public.trip_documents (trip_id, kind, status)
values
  ('00000000-0000-0000-0000-00000000f002', 'service_order', 'verified'),
  ('00000000-0000-0000-0000-00000000f002', 'insurance', 'verified'),
  ('00000000-0000-0000-0000-00000000f002', 'pod', 'verified');

set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');

select is(
  (select (public.close_trip('00000000-0000-0000-0000-00000000f002')->>'closed')::boolean),
  true,
  'close_trip con todo completo cierra el viaje'
);

select is(
  (select status::text from public.trips where id = '00000000-0000-0000-0000-00000000f002'),
  'closed',
  'el viaje queda cerrado'
);

-- ---------------------------------------------------------------------------
-- Reportes y camiones disponibles respetan el permiso
-- ---------------------------------------------------------------------------

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a2');

select is(
  (select count(*)::int from public.logistics_profit_by_client),
  0,
  'un empleado sin permiso no ve reportes de ganancia'
);

select is(
  (select count(*)::int from public.logistics_available_trucks),
  0,
  'un empleado sin permiso no ve camiones disponibles'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a3');

select is(
  (select array_agg(plate order by plate) from public.logistics_available_trucks),
  array['AAA-001'],
  'con permiso solo se ven camiones marcados como disponibles'
);

select * from finish();

rollback;