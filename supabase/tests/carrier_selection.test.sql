begin;

select plan(22);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

create or replace function pg_temp.act_as(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated')::text,
    true
  );
  set local role authenticated;
end;
$$;

grant execute on function pg_temp.act_as(uuid) to public;

-- Users
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'logistics@example.test', '{}'),
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'client@example.test', '{}'),
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'carrier-a@example.test', '{}'),
  ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'carrier-b@example.test', '{}'),
  ('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'carrier-c@example.test', '{}'),
  ('00000000-0000-0000-0000-0000000000c4', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'carrier-d@example.test', '{}'),
  ('00000000-0000-0000-0000-0000000000c5', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'carrier-e@example.test', '{}'),
  ('00000000-0000-0000-0000-0000000000c6', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'carrier-f@example.test', '{}'),
  ('00000000-0000-0000-0000-0000000000c7', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'carrier-g@example.test', '{}')
on conflict (id) do nothing;

-- Companies: client + carriers (A near, B mid, C wrong type, D few axles,
-- E low capacity, F far away, G unverified)
insert into public.companies (id, name, type, verification_status)
values
  ('10000000-0000-0000-0000-0000000000b1', 'Client Co', 'client', 'verified'),
  ('10000000-0000-0000-0000-0000000000c1', 'Carrier A', 'carrier', 'verified'),
  ('10000000-0000-0000-0000-0000000000c2', 'Carrier B', 'carrier', 'verified'),
  ('10000000-0000-0000-0000-0000000000c3', 'Carrier C', 'carrier', 'verified'),
  ('10000000-0000-0000-0000-0000000000c4', 'Carrier D', 'carrier', 'verified'),
  ('10000000-0000-0000-0000-0000000000c5', 'Carrier E', 'carrier', 'verified'),
  ('10000000-0000-0000-0000-0000000000c6', 'Carrier F', 'carrier', 'verified'),
  ('10000000-0000-0000-0000-0000000000c7', 'Carrier G', 'carrier', 'pending');

-- Profiles (roles + company membership)
update public.profiles set role = 'logistics' where id = '00000000-0000-0000-0000-0000000000a1';
update public.profiles set role = 'client', company_id = '10000000-0000-0000-0000-0000000000b1' where id = '00000000-0000-0000-0000-0000000000b1';
update public.profiles set role = 'carrier', company_id = '10000000-0000-0000-0000-0000000000c1' where id = '00000000-0000-0000-0000-0000000000c1';
update public.profiles set role = 'carrier', company_id = '10000000-0000-0000-0000-0000000000c2' where id = '00000000-0000-0000-0000-0000000000c2';
update public.profiles set role = 'carrier', company_id = '10000000-0000-0000-0000-0000000000c3' where id = '00000000-0000-0000-0000-0000000000c3';
update public.profiles set role = 'carrier', company_id = '10000000-0000-0000-0000-0000000000c4' where id = '00000000-0000-0000-0000-0000000000c4';
update public.profiles set role = 'carrier', company_id = '10000000-0000-0000-0000-0000000000c5' where id = '00000000-0000-0000-0000-0000000000c5';
update public.profiles set role = 'carrier', company_id = '10000000-0000-0000-0000-0000000000c6' where id = '00000000-0000-0000-0000-0000000000c6';
update public.profiles set role = 'carrier', company_id = '10000000-0000-0000-0000-0000000000c7' where id = '00000000-0000-0000-0000-0000000000c7';

-- Load: Monterrey origin, caja seca, needs 3+ axles and 20,000 kg capacity
insert into public.loads (
  id, client_company_id, status, truck_type, weight_kg, min_axles,
  origin_lat, origin_lng
)
values (
  '20000000-0000-0000-0000-000000000001',
  '10000000-0000-0000-0000-0000000000b1',
  'published', 'dry_van', 20000, 3,
  25.6866, -100.3161
);

-- Available units
insert into public.trucks (id, company_id, truck_type, axles, capacity_kg, status, current_lat, current_lng)
values
  -- A: compatible, in Monterrey
  ('30000000-0000-0000-0000-0000000000c1', '10000000-0000-0000-0000-0000000000c1', 'dry_van', 3, 24000, 'available', 25.70, -100.30),
  -- B: compatible, in Saltillo (~80 km)
  ('30000000-0000-0000-0000-0000000000c2', '10000000-0000-0000-0000-0000000000c2', 'dry_van', 4, 28000, 'available', 25.42, -101.00),
  -- C: wrong truck type
  ('30000000-0000-0000-0000-0000000000c3', '10000000-0000-0000-0000-0000000000c3', 'flatbed', 3, 24000, 'available', 25.70, -100.30),
  -- D: not enough axles
  ('30000000-0000-0000-0000-0000000000c4', '10000000-0000-0000-0000-0000000000c4', 'dry_van', 2, 24000, 'available', 25.70, -100.30),
  -- E: not enough capacity
  ('30000000-0000-0000-0000-0000000000c5', '10000000-0000-0000-0000-0000000000c5', 'dry_van', 3, 8000, 'available', 25.70, -100.30),
  -- F: compatible but in Mexico City (far from origin)
  ('30000000-0000-0000-0000-0000000000c6', '10000000-0000-0000-0000-0000000000c6', 'dry_van', 3, 24000, 'available', 19.4326, -99.1332),
  -- G: compatible but carrier not verified
  ('30000000-0000-0000-0000-0000000000c7', '10000000-0000-0000-0000-0000000000c7', 'dry_van', 3, 24000, 'available', 25.70, -100.30);

-- ---------------------------------------------------------------------------
-- Schema
-- ---------------------------------------------------------------------------

select has_table('public', 'load_carrier_offers', 'load_carrier_offers table exists');

select is(
  (select relrowsecurity from pg_class where oid = 'public.load_carrier_offers'::regclass),
  true,
  'RLS is enabled on load_carrier_offers'
);

-- ---------------------------------------------------------------------------
-- Role checks in offer_load_to_carriers
-- ---------------------------------------------------------------------------

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select throws_ok(
  $$select public.offer_load_to_carriers(
    '20000000-0000-0000-0000-000000000001',
    array['10000000-0000-0000-0000-0000000000c1']::uuid[]
  )$$,
  null,
  null,
  'a client cannot offer a load to carriers'
);
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1');
select throws_ok(
  $$select public.offer_load_to_carriers(
    '20000000-0000-0000-0000-000000000001',
    array['10000000-0000-0000-0000-0000000000c1']::uuid[]
  )$$,
  null,
  null,
  'a carrier cannot offer a load to carriers'
);
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select lives_ok(
  $$select public.offer_load_to_carriers(
    '20000000-0000-0000-0000-000000000001',
    array[
      '10000000-0000-0000-0000-0000000000c1',
      '10000000-0000-0000-0000-0000000000c2'
    ]::uuid[]
  )$$,
  'logistics can offer a load to several carriers'
);
reset role;

select is(
  (select count(*)::int from public.load_carrier_offers
    where load_id = '20000000-0000-0000-0000-000000000001'),
  2,
  'one offer row is created per selected carrier'
);

-- Idempotence: repeating the same offer does not duplicate rows or notifications
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select lives_ok(
  $$select public.offer_load_to_carriers(
    '20000000-0000-0000-0000-000000000001',
    array[
      '10000000-0000-0000-0000-0000000000c1',
      '10000000-0000-0000-0000-0000000000c2'
    ]::uuid[]
  )$$,
  'offering the same load to the same carriers again does not fail'
);
reset role;

select is(
  (select count(*)::int from public.load_carrier_offers
    where load_id = '20000000-0000-0000-0000-000000000001'),
  2,
  'repeating the offer does not duplicate rows'
);

select is(
  (select count(*)::int from public.notifications
    where type = 'load_offered'
      and user_id in (
        '00000000-0000-0000-0000-0000000000c1',
        '00000000-0000-0000-0000-0000000000c2'
      )),
  2,
  'exactly one load_offered notification per carrier, even after repeating'
);

-- ---------------------------------------------------------------------------
-- RLS on load_carrier_offers
-- ---------------------------------------------------------------------------

select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1');
select is(
  (select count(*)::int from public.load_carrier_offers),
  1,
  'a carrier sees only one offer (its own)'
);
select is(
  (select carrier_company_id from public.load_carrier_offers limit 1),
  '10000000-0000-0000-0000-0000000000c1'::uuid,
  'the visible offer belongs to the carrier company'
);
select throws_ok(
  $$insert into public.load_carrier_offers (load_id, carrier_company_id, offered_by, status)
    values (
      '20000000-0000-0000-0000-000000000001',
      '10000000-0000-0000-0000-0000000000c3',
      '00000000-0000-0000-0000-0000000000c1',
      'offered'
    )$$,
  '42501',
  null,
  'a carrier cannot insert offers directly'
);
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select is(
  (select count(*)::int from public.load_carrier_offers),
  0,
  'a client sees no carrier offers'
);
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select is(
  (select count(*)::int from public.load_carrier_offers),
  2,
  'logistics sees all carrier offers'
);

-- ---------------------------------------------------------------------------
-- recommend_carriers_for_load
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1 from public.recommend_carriers_for_load('20000000-0000-0000-0000-000000000001')
    where carrier_company_id = '10000000-0000-0000-0000-0000000000c1'
  ),
  'a compatible nearby carrier is recommended'
);

select ok(
  not exists (
    select 1 from public.recommend_carriers_for_load('20000000-0000-0000-0000-000000000001')
    where carrier_company_id = '10000000-0000-0000-0000-0000000000c3'
  ),
  'a carrier with the wrong unit type is not recommended'
);

select ok(
  not exists (
    select 1 from public.recommend_carriers_for_load('20000000-0000-0000-0000-000000000001')
    where carrier_company_id = '10000000-0000-0000-0000-0000000000c4'
  ),
  'a carrier without enough axles is not recommended'
);

select ok(
  not exists (
    select 1 from public.recommend_carriers_for_load('20000000-0000-0000-0000-000000000001')
    where carrier_company_id = '10000000-0000-0000-0000-0000000000c5'
  ),
  'a carrier without enough capacity is not recommended'
);

select ok(
  not exists (
    select 1 from public.recommend_carriers_for_load('20000000-0000-0000-0000-000000000001')
    where carrier_company_id = '10000000-0000-0000-0000-0000000000c6'
  ),
  'a carrier too far from the origin is not recommended'
);

select ok(
  not exists (
    select 1 from public.recommend_carriers_for_load('20000000-0000-0000-0000-000000000001')
    where carrier_company_id = '10000000-0000-0000-0000-0000000000c7'
  ),
  'an unverified carrier is not recommended'
);

select ok(
  (select score from public.recommend_carriers_for_load('20000000-0000-0000-0000-000000000001')
    where carrier_company_id = '10000000-0000-0000-0000-0000000000c1' limit 1)
  >=
  (select score from public.recommend_carriers_for_load('20000000-0000-0000-0000-000000000001')
    where carrier_company_id = '10000000-0000-0000-0000-0000000000c2' limit 1),
  'the carrier closer to the origin scores at least as high as the farther one'
);
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select throws_ok(
  $$select * from public.recommend_carriers_for_load('20000000-0000-0000-0000-000000000001')$$,
  null,
  null,
  'a client cannot request carrier recommendations'
);
reset role;

select * from finish();

rollback;