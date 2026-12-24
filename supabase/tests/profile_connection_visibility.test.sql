-- pgTAP: visibilidad entre perfiles (cliente, transportista, gerente, coordinador, operador).
--
-- Cubre:
--   1. El cliente solo crea cargas hacia Logística; nunca las publica a transportistas.
--   2. Los transportistas solo ven cargas publicadas por Logística.
--   3. Tras contratar el viaje, cada perfil ve solo los documentos, chats e
--      información del viaje que le corresponden.
--
-- Los datos se insertan como superusuario y las aserciones corren como
-- `authenticated` con el JWT del perfil correspondiente (RLS real).

begin;

select plan(24);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function pg_temp.act_as(p_user uuid)
returns void
language plpgsql
as $$
begin
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated')::text,
    true
  );
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  execute 'set local role authenticated';
end;
$$;

create or replace function pg_temp.act_as_superuser()
returns void
language plpgsql
as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
end;
$$;

grant execute on function pg_temp.act_as(uuid) to public;
grant execute on function pg_temp.act_as_superuser() to public;

-- ---------------------------------------------------------------------------
-- Usuarios
-- ---------------------------------------------------------------------------

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
values
  ('a0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'client-a@example.test', '', now(), now()),
  ('a0000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'client-b@example.test', '', now(), now()),
  ('a0000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'carrier-a@example.test', '', now(), now()),
  ('a0000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'carrier-b@example.test', '', now(), now()),
  ('a0000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'jp-owner@example.test', '', now(), now()),
  ('a0000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'manager@example.test', '', now(), now()),
  ('a0000000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'coordinator@example.test', '', now(), now()),
  ('a0000000-0000-0000-0000-000000000008', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'operator@example.test', '', now(), now()),
  ('a0000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'operator-other@example.test', '', now(), now())
on conflict (id) do nothing;

insert into public.profiles (id, role, full_name)
values
  ('a0000000-0000-0000-0000-000000000001', 'shipper', 'Cliente A'),
  ('a0000000-0000-0000-0000-000000000002', 'shipper', 'Cliente B'),
  ('a0000000-0000-0000-0000-000000000003', 'carrier', 'Transportista A'),
  ('a0000000-0000-0000-0000-000000000004', 'carrier', 'Transportista B'),
  ('a0000000-0000-0000-0000-000000000005', 'logistics', 'JP Logística'),
  ('a0000000-0000-0000-0000-000000000006', 'logistics', 'Gerente'),
  ('a0000000-0000-0000-0000-000000000007', 'logistics', 'Coordinador'),
  ('a0000000-0000-0000-0000-000000000008', 'logistics', 'Operador'),
  ('a0000000-0000-0000-0000-000000000009', 'logistics', 'Operador sin asignación')
on conflict (id) do update set role = excluded.role, full_name = excluded.full_name;

insert into public.logistics_team_members (user_id, owner_id, team_role)
values
  ('a0000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000005', 'manager'),
  ('a0000000-0000-0000-0000-000000000007', 'a0000000-0000-0000-0000-000000000005', 'coordinator'),
  ('a0000000-0000-0000-0000-000000000008', 'a0000000-0000-0000-0000-000000000005', 'operator'),
  ('a0000000-0000-0000-0000-000000000009', 'a0000000-0000-0000-0000-000000000005', 'operator')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Cargas
--   L1: del cliente A, enviada a Logística, sin publicar.
--   L2: publicada por Logística a transportistas (pertenece al cliente A).
--   L3: del cliente B, enviada a Logística, sin publicar.
-- ---------------------------------------------------------------------------

insert into public.loads (id, shipper_id, status, origin_city, destination_city, published_by)
values
  ('b0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'pending_logistics', 'Monterrey', 'Guadalajara', null),
  ('b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'published', 'Monterrey', 'Guadalajara', 'a0000000-0000-0000-0000-000000000005'),
  ('b0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000002', 'pending_logistics', 'Guadalajara', 'Monterrey', null);

-- ---------------------------------------------------------------------------
-- Viaje contratado (carga L2) con transportista A y operador asignado
-- ---------------------------------------------------------------------------

insert into public.trips (id, load_id, shipper_id, carrier_id, logistics_owner_id, operator_id, status)
values (
  'c0000000-0000-0000-0000-000000000001',
  'b0000000-0000-0000-0000-000000000002',
  'a0000000-0000-0000-0000-000000000001',
  'a0000000-0000-0000-0000-000000000003',
  'a0000000-0000-0000-0000-000000000005',
  'a0000000-0000-0000-0000-000000000008',
  'contracted'
);

-- Documentos por audiencia: client, carrier, operator, internal.
insert into public.trip_documents (id, trip_id, kind, audience, uploaded_by)
values
  ('d0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'client_invoice', 'client', 'a0000000-0000-0000-0000-000000000005'),
  ('d0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000001', 'carrier_contract', 'carrier', 'a0000000-0000-0000-0000-000000000005'),
  ('d0000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000001', 'delivery_evidence', 'operator', 'a0000000-0000-0000-0000-000000000008'),
  ('d0000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-000000000001', 'margin_sheet', 'internal', 'a0000000-0000-0000-0000-000000000005');

-- Mensajes por canal: client, carrier, operator, internal.
insert into public.trip_messages (id, trip_id, channel, sender_id, body)
values
  ('e0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'client', 'a0000000-0000-0000-0000-000000000001', 'Mensaje cliente'),
  ('e0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000001', 'carrier', 'a0000000-0000-0000-0000-000000000003', 'Mensaje transportista'),
  ('e0000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000001', 'operator', 'a0000000-0000-0000-0000-000000000008', 'Mensaje operador'),
  ('e0000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-000000000001', 'internal', 'a0000000-0000-0000-0000-000000000006', 'Nota interna');

-- ---------------------------------------------------------------------------
-- 1. Cliente: solo crea cargas hacia Logística
-- ---------------------------------------------------------------------------

select pg_temp.act_as('a0000000-0000-0000-0000-000000000001');

select lives_ok(
  $$insert into public.loads (id, shipper_id, status, origin_city, destination_city)
    values ('b0000000-0000-0000-0000-000000000010', 'a0000000-0000-0000-0000-000000000001', 'pending_logistics', 'Monterrey', 'Guadalajara')$$,
  'el cliente puede crear una carga enviada a Logística'
);

select throws_ok(
  $$insert into public.loads (id, shipper_id, status, origin_city, destination_city, published_by)
    values ('b0000000-0000-0000-0000-000000000011', 'a0000000-0000-0000-0000-000000000001', 'published', 'Monterrey', 'Guadalajara', 'a0000000-0000-0000-0000-000000000001')$$,
  '42501',
  null,
  'el cliente no puede publicar una carga directamente a transportistas'
);

select is(
  (select count(*)::int from public.loads where shipper_id = 'a0000000-0000-0000-0000-000000000001'),
  3,
  'el cliente A ve solo sus propias cargas (L1, L2 y la nueva)'
);

select is(
  (select count(*)::int from public.loads where id = 'b0000000-0000-0000-0000-000000000003'),
  0,
  'el cliente A no ve la carga del cliente B'
);

-- ---------------------------------------------------------------------------
-- 2. Transportista: solo cargas publicadas por Logística
-- ---------------------------------------------------------------------------

select pg_temp.act_as('a0000000-0000-0000-0000-000000000004');

select is(
  (select count(*)::int from public.loads),
  1,
  'el transportista B solo ve una carga: la publicada por Logística'
);

select is(
  (select count(*)::int from public.loads where id = 'b0000000-0000-0000-0000-000000000002'),
  1,
  'el transportista ve la carga publicada por Logística'
);

select is(
  (select count(*)::int from public.loads where status <> 'published'),
  0,
  'el transportista no ve cargas sin publicar'
);

select throws_ok(
  $$insert into public.loads (id, shipper_id, status, origin_city, destination_city)
    values ('b0000000-0000-0000-0000-000000000012', 'a0000000-0000-0000-0000-000000000004', 'pending_logistics', 'Monterrey', 'Guadalajara')$$,
  '42501',
  null,
  'el transportista no puede crear cargas'
);

-- ---------------------------------------------------------------------------
-- 3. Viaje contratado: cliente
-- ---------------------------------------------------------------------------

select pg_temp.act_as('a0000000-0000-0000-0000-000000000001');

select is(
  (select count(*)::int from public.trips where id = 'c0000000-0000-0000-0000-000000000001'),
  1,
  'el cliente ve su viaje contratado'
);

select results_eq(
  $$select audience::text from public.trip_documents order by audience$$,
  $$values ('client'::text)$$,
  'el cliente solo ve los documentos dirigidos a él'
);

select results_eq(
  $$select channel::text from public.trip_messages order by channel$$,
  $$values ('client'::text)$$,
  'el cliente solo ve el chat del canal cliente'
);

-- ---------------------------------------------------------------------------
-- Transportista contratado
-- ---------------------------------------------------------------------------

select pg_temp.act_as('a0000000-0000-0000-0000-000000000003');

select results_eq(
  $$select audience::text from public.trip_documents order by audience$$,
  $$values ('carrier'::text)$$,
  'el transportista contratado solo ve sus documentos'
);

select results_eq(
  $$select channel::text from public.trip_messages order by channel$$,
  $$values ('carrier'::text)$$,
  'el transportista contratado solo ve el chat del canal transportista'
);

-- Transportista sin relación con el viaje
select pg_temp.act_as('a0000000-0000-0000-0000-000000000004');

select is(
  (select count(*)::int from public.trip_documents) + (select count(*)::int from public.trip_messages),
  0,
  'un transportista ajeno al viaje no ve documentos ni mensajes'
);

-- ---------------------------------------------------------------------------
-- Gerente: ve todo el viaje, incluido lo interno
-- ---------------------------------------------------------------------------

select pg_temp.act_as('a0000000-0000-0000-0000-000000000006');

select is(
  (select count(*)::int from public.trip_documents where trip_id = 'c0000000-0000-0000-0000-000000000001'),
  4,
  'el gerente ve todos los documentos del viaje'
);

select is(
  (select count(*)::int from public.trip_messages where trip_id = 'c0000000-0000-0000-0000-000000000001'),
  4,
  'el gerente ve todos los canales de chat del viaje'
);

-- ---------------------------------------------------------------------------
-- Coordinador: opera el viaje y ve lo interno
-- ---------------------------------------------------------------------------

select pg_temp.act_as('a0000000-0000-0000-0000-000000000007');

select is(
  (select count(*)::int from public.trips where id = 'c0000000-0000-0000-0000-000000000001'),
  1,
  'el coordinador ve el viaje'
);

select is(
  (select count(*)::int from public.trip_messages where channel = 'internal'),
  1,
  'el coordinador ve el chat interno'
);

-- ---------------------------------------------------------------------------
-- Operador asignado: solo lo operativo
-- ---------------------------------------------------------------------------

select pg_temp.act_as('a0000000-0000-0000-0000-000000000008');

select results_eq(
  $$select audience::text from public.trip_documents order by audience$$,
  $$values ('operator'::text)$$,
  'el operador asignado solo ve los documentos operativos'
);

select results_eq(
  $$select channel::text from public.trip_messages order by channel$$,
  $$values ('operator'::text)$$,
  'el operador asignado solo ve el chat operativo'
);

-- Operador sin asignación al viaje
select pg_temp.act_as('a0000000-0000-0000-0000-000000000009');

select is(
  (select count(*)::int from public.trips where id = 'c0000000-0000-0000-0000-000000000001'),
  0,
  'un operador no asignado no ve el viaje'
);

-- ---------------------------------------------------------------------------
-- Cliente ajeno al viaje
-- ---------------------------------------------------------------------------

select pg_temp.act_as('a0000000-0000-0000-0000-000000000002');

select is(
  (select count(*)::int from public.trips)
    + (select count(*)::int from public.trip_documents)
    + (select count(*)::int from public.trip_messages),
  0,
  'un cliente ajeno al viaje no ve viaje, documentos ni mensajes'
);

select pg_temp.act_as_superuser();

select * from finish();

rollback;