-- pgTAP tests: operator default truck (RLS + assign_operator_truck RPC)
begin;

select plan(11);

create function pg_temp.raises(p_sql text) returns boolean
language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when others then
  return true;
end;
$$;

-- Fixtures (run as the table owner, bypassing RLS)
insert into auth.users (id, email) values
  ('a0000000-0000-0000-0000-000000000001', 'owner-a@example.test'),
  ('b0000000-0000-0000-0000-000000000001', 'owner-b@example.test'),
  ('a0000000-0000-0000-0000-000000000002', 'operator-a@example.test');

insert into public.companies (id, name) values
  ('a1000000-0000-0000-0000-000000000001', 'Company A'),
  ('b1000000-0000-0000-0000-000000000001', 'Company B');

insert into public.company_members (company_id, user_id, role) values
  ('a1000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'owner'),
  ('b1000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'owner');

insert into public.vehicles (id, company_id, plate) values
  ('a2000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'AAA-001'),
  ('a2000000-0000-0000-0000-000000000002', 'a1000000-0000-0000-0000-000000000001', 'AAA-002'),
  ('b2000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 'BBB-001');

insert into public.operators (id, company_id, user_id) values
  ('a3000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002');

-- Schema checks
select has_column('public', 'operators', 'default_vehicle_id', 'operators has default_vehicle_id');

select has_function(
  'public',
  'assign_operator_truck',
  array['uuid', 'uuid'],
  'assign_operator_truck(uuid, uuid) exists'
);

select is(
  (select relrowsecurity from pg_class where oid = 'public.operators'::regclass),
  true,
  'RLS is enabled on operators'
);

-- Act as owner of company A
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);

select lives_ok(
  $$select public.assign_operator_truck('a3000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001')$$,
  'owner can assign a truck of the same company to an operator'
);

select is(
  (select default_vehicle_id from public.operators where id = 'a3000000-0000-0000-0000-000000000001'),
  'a2000000-0000-0000-0000-000000000001'::uuid,
  'operator default vehicle is the assigned truck'
);

select ok(
  pg_temp.raises($$select public.assign_operator_truck('a3000000-0000-0000-0000-000000000001', 'b2000000-0000-0000-0000-000000000001')$$),
  'vehicle from another company is rejected'
);

select is(
  (select default_vehicle_id from public.operators where id = 'a3000000-0000-0000-0000-000000000001'),
  'a2000000-0000-0000-0000-000000000001'::uuid,
  'rejected assignment leaves the previous truck untouched'
);

select lives_ok(
  $$select public.assign_operator_truck('a3000000-0000-0000-0000-000000000001', null)$$,
  'owner can unassign the truck'
);

select is(
  (select default_vehicle_id from public.operators where id = 'a3000000-0000-0000-0000-000000000001'),
  null::uuid,
  'operator has no default vehicle after unassigning'
);

-- Act as owner of company B (a different company)
select set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);

select ok(
  pg_temp.raises($$select public.assign_operator_truck('a3000000-0000-0000-0000-000000000001', 'b2000000-0000-0000-0000-000000000001')$$),
  'owner of another company cannot assign a truck to the operator'
);

-- Anonymous callers cannot execute the RPC
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

select ok(
  pg_temp.raises($$select public.assign_operator_truck('a3000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001')$$),
  'anonymous role cannot call the RPC'
);

reset role;

select * from finish();

rollback;