-- Y2 · Who reads the profile of whom (docs/decisiones.md, Y2-D5 to Y2-D7):
--   * role x own row / teammate / other company, and the phone in each;
--   * the names of one's company by company_teammates, never a phone;
--   * the Gerente keeps the phones of Mi empresa and Flota → Coordinadores;
--   * the phone to call during a trip is operators.phone and does not change;
--   * the queries of the installed app (Android 0.3.0) still answer the same
--     for the accounts that make them.
begin;
create extension if not exists pgtap with schema extensions;

select plan(38);

create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a1630000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.cid(p_n integer)
returns uuid
language sql
immutable
as $$ select ('c1630000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

-- Everybody has a phone of their own: +5281000000NN.
create function tests.phone(p_n integer)
returns text
language sql
immutable
as $$ select '+5281000000' || lpad(p_n::text, 2, '0') $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'y2-' || p_n || '@y2.test', now(),
          case when p_role = 'operator' then '{"provisioned_by": "redeem-invitation"}'::jsonb end,
          jsonb_build_object('role', p_role, 'phone', tests.phone(p_n), 'full_name', 'Prueba ' || p_n), now(), now());
$$;

create function tests.run(p_n integer, p_sql text)
returns text
language plpgsql
as $$
declare
  v text;
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', tests.id(p_n), 'role', 'authenticated', 'aal', 'aal2')::text, true);
  execute 'set local role authenticated';
  execute p_sql into v;
  execute 'reset role';
  return v;
exception
  when others then
    execute 'reset role';
    raise;
end;
$$;

-- The last digits of the phones p_n reads in profiles, in order: "02,03".
create function tests.phones(p_n integer)
returns text
language sql
as $$
  select coalesce(tests.run(p_n,
    'select string_agg(right(phone, 2), '','' order by phone) from public.profiles where phone like ''+5281000000%'''), '');
$$;

-- The names p_n reads in company_teammates.
create function tests.names(p_n integer)
returns text
language sql
as $$
  select coalesce(tests.run(p_n,
    'select string_agg(replace(full_name, ''Prueba '', ''''), '','' order by user_id) from public.company_teammates()'), '');
$$;

grant execute on all functions in schema tests to authenticated, anon;

-- ---------------------------------------------------------------------------
-- Fixtures. Carrier 1: 1 Gerente · 2 and 3 coordinators · 4 and 5 operators.
-- Carrier 2 (hombre-camión): 6 Gerente · 7 operator. Client 3: 8 administrator
-- · 9 and 10 employees. Client 4: 11. Without a company: 12 coordinator, 13
-- principal of Logística, 14 admin.
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'manager'), (2, 'coordinator'), (3, 'coordinator'), (4, 'operator'), (5, 'operator'), (6, 'manager'),
  (7, 'operator'), (8, 'shipper'), (9, 'shipper'), (10, 'shipper'), (11, 'shipper'), (12, 'coordinator'),
  (13, 'shipper'), (14, 'shipper')) v (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(13);
update public.profiles set role = 'admin' where id = tests.id(14);

insert into public.companies (id, type, legal_name, rfc, status, is_owner_operator) values
  (tests.cid(1), 'carrier', 'Fletes Y2, S.A. de C.V.', 'FYD010101AB1', 'approved', false),
  (tests.cid(2), 'carrier', 'Hombre Camión Y2', 'HCYD010101AB2', 'approved', true),
  (tests.cid(3), 'shipper', 'Cliente Y2, S.A. de C.V.', 'CYD010101AB3', 'approved', false),
  (tests.cid(4), 'shipper', 'Otro Cliente Y2, S.A. de C.V.', 'OYD010101AB4', 'approved', false);
update public.profiles set company_id = tests.cid(1) where id in (tests.id(1), tests.id(2), tests.id(3), tests.id(4), tests.id(5));
update public.profiles set company_id = tests.cid(2) where id in (tests.id(6), tests.id(7));
update public.profiles set company_id = tests.cid(3) where id = tests.id(8);
update public.profiles set company_id = tests.cid(3) where id in (tests.id(9), tests.id(10));
update public.profiles set company_id = tests.cid(4) where id = tests.id(11);

-- The coordinator 2 runs a business unit with the operator 4; the 5 is in another.
insert into public.business_units (id, company_id, name) values
  (tests.cid(21), tests.cid(1), 'Norte Y2'), (tests.cid(22), tests.cid(1), 'Sur Y2');
insert into public.business_unit_coordinators (company_id, business_unit_id, profile_id)
values (tests.cid(1), tests.cid(21), tests.id(2)), (tests.cid(1), tests.cid(22), tests.id(3));
insert into public.operators (id, company_id, business_unit_id, profile_id, full_name, phone) values
  (tests.id(104), tests.cid(1), tests.cid(21), tests.id(4), 'Prueba 4', tests.phone(4)),
  (tests.id(105), tests.cid(1), tests.cid(22), tests.id(5), 'Prueba 5', tests.phone(5));

-- ---------------------------------------------------------------------------
-- 1. The phones each role reads in profiles
-- ---------------------------------------------------------------------------
select is(tests.phones(1), '01,02,03,04,05', 'the Gerente reads the phones of their company, and of no other');
select is(tests.phones(2), '02', 'a coordinator reads only their own: neither the Gerente, a coordinator nor an operator');
select is(tests.phones(4), '04', 'an operator reads only their own');
select is(tests.phones(6), '06,07', 'a hombre-camión reads the ones of their company');
select is(tests.phones(8), '08', 'the main administrator of a client reads only their own');
select is(tests.phones(9), '09', 'an employee of a client reads only their own');
select is(tests.phones(12), '12', 'an account without a company reads only its own');
select is(tests.phones(13), '13', 'Logística reads only its own');
select is(tests.phones(14), '01,02,03,04,05,06,07,08,09,10,11,12,13,14', 'an admin reads all of them');

-- Asking for one teammate by their id, or by their phone, answers nothing.
select is(tests.run(p_n, format('select count(*) from public.profiles where id = %L', tests.id(p_mate))), '0',
          format('%s asks for the row of %s and gets none', p_n, p_mate))
from (values (2, 1), (2, 3), (4, 2), (9, 8), (9, 10), (8, 9), (1, 6), (9, 11)) v (p_n, p_mate);
select is(tests.run(9, format('select count(*) from public.profiles where phone = %L', tests.phone(10))), '0',
          'nor does a filter by phone say that it is there');

-- ---------------------------------------------------------------------------
-- 2. The names, for everybody in the company
-- ---------------------------------------------------------------------------
select is(tests.names(2), '1,2,3,4,5', 'a coordinator reads the names of their company');
select is(tests.names(4), '1,2,3,4,5', 'an operator too');
select is(tests.names(9), '8,9,10', 'and an employee of a client, those of theirs');
select is(tests.names(11), '11', 'never those of another company');
select is(tests.names(12), '', 'an account without a company reads none');
select is(tests.names(13), '', 'nor does Logística, which has no company');
select is(
  (select pg_get_function_result('public.company_teammates()'::regprocedure)),
  'TABLE(user_id uuid, full_name text)', 'the function has no phone to return'
);
select ok(not has_function_privilege('anon', 'public.company_teammates()', 'execute'), 'and it is not for anon');

update public.client_members set active = false, deactivated_at = now() where user_id = tests.id(10);
select is(tests.names(10) || '/' || tests.phones(10), '/10', 'an employee their company deactivated reads only themself');

-- ---------------------------------------------------------------------------
-- 3. The phone to call during a trip: the operators, as before
-- ---------------------------------------------------------------------------
select is(tests.run(1, 'select string_agg(right(phone, 2), '','' order by phone) from public.operators'), '04,05',
          'the Gerente has the phones of their operators');
select is(tests.run(2, 'select string_agg(right(phone, 2), '','' order by phone) from public.operators'), '04',
          'a coordinator, those of the business units they run');
select is(tests.run(4, 'select string_agg(right(phone, 2), '','' order by phone) from public.operators'), '04',
          'an operator, only their own');

-- ---------------------------------------------------------------------------
-- 4. What the installed app asks (0.3.0). The same columns and filters as its
--    PostgREST selects, which e2e/tests/teammate-phones.spec.ts sends as they are.
-- ---------------------------------------------------------------------------
-- PROFILE_SELECT: every account, on opening the app.
select is(
  tests.run(n, format($q$
    select concat_ws('/', p.role, p.company_id is not null, p.full_name, right(p.phone, 2), c.is_owner_operator,
      (select count(*) from public.terms_acceptances t where t.user_id = p.id))
    from public.profiles p left join public.companies c on c.id = p.company_id where p.id = %L $q$, tests.id(n))),
  expected, format('the app opens the account of %s', who)
)
from (values
  (1, 'manager/t/Prueba 1/01/f/0', 'the Gerente'), (2, 'coordinator/t/Prueba 2/02/f/0', 'a coordinator'),
  (4, 'operator/t/Prueba 4/04/f/0', 'an operator'), (6, 'manager/t/Prueba 6/06/t/0', 'a hombre-camión'),
  (9, 'shipper/t/Prueba 9/09/f/0', 'an employee of a client')) v (n, expected, who);
-- loadManagerCompany: Mi empresa, only for the Gerente.
select is(
  tests.run(1, format($q$ select string_agg(full_name || ' ' || right(phone, 2), ',' order by full_name, id)
    from public.profiles where company_id = %L and role = 'coordinator' $q$, tests.cid(1))),
  'Prueba 2 02,Prueba 3 03', 'Mi empresa still lists the coordinators with their phone'
);
-- The count that hides the internal chat of a hombre-camión who works alone. The
-- app reads it only for the Gerente of one (hidesInternalChat).
select is(tests.run(6, format('select count(*) from public.profiles where company_id = %L', tests.cid(2))), '2',
          'the hombre-camión with an operator still counts two, so the internal chat shows');
-- And saving one's own phone.
select is(tests.run(2, format($q$ with x as (update public.profiles set phone = '+528100000022' where id = %L returning phone)
  select phone from x $q$, tests.id(2))), '+528100000022', 'an account still changes its own phone');

select * from finish();
rollback;
