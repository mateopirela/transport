-- X4 · The admin corrects a company's person type
-- (20261219000000_admin_taxpayer_type.sql):
--   * only an admin with the second factor calls admin_set_company_taxpayer_type;
--   * a persona moral needs its legal representative: the company's, or the
--     one the admin types when it has none (it never replaces the company's);
--   * the documents asked follow the new type; the status does not change;
--   * every change leaves one row in audit_log; an unchanged type writes nothing.
begin;
create extension if not exists pgtap with schema extensions;

select plan(24);

-- ---------------------------------------------------------------------------
-- Test helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create schema tests;
grant usage on schema tests to anon, authenticated, service_role;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a9300000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'x4-' || p_n || '@x4.test', now(),
          jsonb_build_object('role', p_role, 'phone', '+52 81 1234 5678', 'full_name', 'Prueba ' || p_n), now(), now());
$$;

-- Runs p_sql as user p_n (role authenticated) and returns its first value.
create function tests.run(p_n integer, p_sql text, p_aal text default 'aal2')
returns text
language plpgsql
as $$
declare
  v text;
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', tests.id(p_n), 'role', 'authenticated', 'aal', p_aal)::text, true);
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

create function tests.payload(p_kind text, p_rfc text, p_extra jsonb)
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'kind', p_kind, 'legalName', 'Empresa ' || p_rfc, 'rfc', p_rfc,
    'fiscalStreet', 'Av. Constitución', 'fiscalExteriorNumber', '400', 'fiscalNeighborhood', 'Centro',
    'fiscalPostalCode', '64000', 'fiscalMunicipality', 'Monterrey', 'fiscalState', 'Nuevo León'
  ) || p_extra;
$$;

-- The company of user p_n (as the owner, outside RLS).
create function tests.company(p_n integer)
returns public.companies
language sql
stable
as $$
  select c.* from public.companies c join public.profiles p on p.company_id = c.id where p.id = tests.id(p_n);
$$;

create function tests.audits(p_company uuid)
returns integer
language sql
stable
as $$ select count(*)::int from public.audit_log where table_name = 'companies' and record_id = p_company $$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

-- 1 client (física, no representative) · 2 Gerente (moral, Ana Pérez) · 3 admin
select tests.new_user(1, 'shipper');
select tests.new_user(2, 'manager');
select tests.new_user(3, 'shipper');
update public.profiles set role = 'admin' where id = tests.id(3);

-- A company document only for personas morales.
insert into public.document_requirements (code, owner_type, taxpayer_type, name, sort_order)
values ('x4_articles', 'company', 'moral', 'Acta constitutiva', 5);

select tests.run(1, $$ select public.register_company(tests.payload('shipper', 'X4FISICA1', '{"personType": "fisica"}')) $$);
select tests.run(2, $$ select public.register_company(tests.payload('carrier', 'X4MORAL01',
  '{"personType": "moral", "legalRepresentativeName": "Ana Pérez"}')) $$);

create temporary table ids on commit drop as
select (tests.company(1)).id as fisica, (tests.company(2)).id as moral;
grant select on ids to authenticated;

-- ---------------------------------------------------------------------------
-- Who may call it
-- ---------------------------------------------------------------------------
select ok(
  not has_function_privilege('anon', 'public.admin_set_company_taxpayer_type(uuid, public.taxpayer_type, text)', 'execute')
  and has_function_privilege('authenticated', 'public.admin_set_company_taxpayer_type(uuid, public.taxpayer_type, text)', 'execute'),
  'signed-in users reach it (the function checks the admin); anon does not'
);
select throws_ok(
  $$ select tests.run(1, format('select public.admin_set_company_taxpayer_type(%L, ''moral'', ''Yo'')', (select fisica from ids))) $$,
  '42501', 'only admins change the person type of a company', 'a member cannot change her own company''s type'
);
select throws_ok(
  $$ select tests.run(2, format('select public.admin_set_company_taxpayer_type(%L, ''fisica'')', (select moral from ids))) $$,
  '42501', 'only admins change the person type of a company', 'nor a Gerente'
);
select throws_ok(
  $$ select tests.run(3, format('select public.admin_set_company_taxpayer_type(%L, ''moral'', ''Ana'')', (select fisica from ids)), 'aal1') $$,
  '42501', 'only admins change the person type of a company', 'nor an admin without the second factor'
);
select is((tests.company(1)).taxpayer_type::text, 'fisica', 'the refused calls changed nothing');

-- ---------------------------------------------------------------------------
-- Validation
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ select tests.run(3, format('select public.admin_set_company_taxpayer_type(%L, null)', (select fisica from ids))) $$,
  '22023', 'the person type must be moral or fisica', 'the type is required'
);
select throws_ok(
  $$ select tests.run(3, format('select public.admin_set_company_taxpayer_type(%L, ''moral'')', gen_random_uuid())) $$,
  'P0002', 'company not found', 'an unknown company'
);
select throws_ok(
  $$ select tests.run(3, format('select public.admin_set_company_taxpayer_type(%L, ''moral'', %L)', (select fisica from ids), repeat('a', 201))) $$,
  '22023', 'invalid legalRepresentativeName', 'a representative of at most 200 characters'
);
select throws_ok(
  $$ select tests.run(3, format('select public.admin_set_company_taxpayer_type(%L, ''moral'', ''  '')', (select fisica from ids))) $$,
  '22023', 'legalRepresentativeName is required for a persona moral',
  'a moral without a representative is refused, as at registration'
);

-- ---------------------------------------------------------------------------
-- física -> moral
-- ---------------------------------------------------------------------------
select ok(
  not exists (select 1 from public.company_missing_requirements((select fisica from ids)) where code = 'x4_articles'),
  'before: the moral-only document is not asked of the física'
);
select is(
  tests.run(3, format('select public.admin_set_company_taxpayer_type(%L, ''moral'', '' Luis Gómez '')', (select fisica from ids))),
  'true', 'the admin makes her a moral, naming the representative'
);
select results_eq(
  $$ select taxpayer_type::text, legal_representative_name, status::text from tests.company(1) $$,
  $$ values ('moral', 'Luis Gómez', 'pending_review') $$,
  'stored, trimmed; the status does not change'
);
select ok(
  exists (select 1 from public.company_missing_requirements((select fisica from ids)) where code = 'x4_articles'),
  'the documents of a moral are asked now'
);
select is(public.company_missing_fields((select fisica from ids)), '{}'::text[], 'and no fiscal field is missing');
select results_eq(
  $$ select actor_id, action, old_data ->> 'taxpayer_type', new_data ->> 'taxpayer_type'
     from public.audit_log where table_name = 'companies' and record_id = (select fisica from ids) $$,
  $$ values (tests.id(3), 'update', 'fisica', 'moral') $$,
  'one audit row with the admin, the old and the new type'
);

-- Unchanged: nothing written.
select is(
  tests.run(3, format('select public.admin_set_company_taxpayer_type(%L, ''moral'', ''Otro'')', (select fisica from ids))),
  'false', 'setting the same type is a no-op'
);
select is(tests.audits((select fisica from ids)), 1, 'with no audit row');
select is((tests.company(1)).legal_representative_name, 'Luis Gómez', 'and the representative is untouched');

-- ---------------------------------------------------------------------------
-- moral -> física -> moral
-- ---------------------------------------------------------------------------
select is(
  tests.run(3, format('select public.admin_set_company_taxpayer_type(%L, ''fisica'')', (select moral from ids))),
  'true', 'the admin makes a moral a física'
);
select results_eq(
  $$ select taxpayer_type::text, legal_representative_name from tests.company(2) $$,
  $$ values ('fisica', 'Ana Pérez') $$,
  'the representative stays (a física may have one)'
);
select ok(
  not exists (select 1 from public.company_missing_requirements((select moral from ids)) where code = 'x4_articles'),
  'the moral-only document is no longer asked'
);
select is(
  tests.run(3, format('select public.admin_set_company_taxpayer_type(%L, ''moral'', ''Otro Nombre'')', (select moral from ids))),
  'true', 'back to moral'
);
select is((tests.company(2)).legal_representative_name, 'Ana Pérez', 'the company''s representative is never replaced');
select is(tests.audits((select moral from ids)), 2, 'two changes, two audit rows');

select * from finish();
rollback;
