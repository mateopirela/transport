-- W7 · The RFC in any format (D58-E1, 20261218000000_rfc_any_format.sql):
--   * register_company and create_company accept any RFC, normalized, from 1
--     to 30 characters, and keep it unique;
--   * companies.taxpayer_type: the person type chosen in the form wins; without
--     it, the length of the RFC tells, as before; the companies that exist
--     keep theirs;
--   * company_missing_fields, company_missing_requirements and submit_document
--     read the column, not the length of the RFC.
begin;
create extension if not exists pgtap with schema extensions;

select plan(22);

-- ---------------------------------------------------------------------------
-- Test helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create schema tests;
grant usage on schema tests to anon, authenticated, service_role;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a9200000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'w7-' || p_n || '@w7.test', now(),
          jsonb_build_object('role', p_role, 'phone', '+52 81 1234 5678', 'full_name', 'Prueba ' || p_n), now(), now());
$$;

create function tests.login(p_n integer)
returns void
language sql
as $$
  select set_config('request.jwt.claims',
    jsonb_build_object('sub', tests.id(p_n), 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;

create function tests.payload(p_kind text, p_rfc text, p_extra jsonb default '{}')
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'kind', p_kind, 'legalName', 'Empresa ' || p_rfc, 'rfc', p_rfc,
    'fiscalStreet', 'Av. Constitución', 'fiscalExteriorNumber', '400', 'fiscalNeighborhood', 'Centro',
    'fiscalPostalCode', '64000', 'fiscalMunicipality', 'Monterrey', 'fiscalState', 'Nuevo León',
    'legalRepresentativeName', 'Ana Pérez'
  ) || p_extra;
$$;

create function tests.company(p_n integer)
returns public.companies
language sql
security definer
stable
as $$
  select c.* from public.companies c join public.profiles p on p.company_id = c.id where p.id = tests.id(p_n);
$$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

select tests.new_user(n, case when n in (1, 2, 6) then 'shipper' else 'manager' end)
from generate_series(1, 7) n;

-- A company document only for personas morales.
insert into public.document_requirements (code, owner_type, taxpayer_type, name, sort_order)
values ('w7_articles', 'company', 'moral', 'Acta constitutiva', 5);

-- ---------------------------------------------------------------------------
-- The table
-- ---------------------------------------------------------------------------
select ok(
  not exists (select 1 from pg_constraint where conname = 'companies_rfc_format'),
  'the format of the SAT is no longer a check on the table'
);
select col_not_null('public', 'companies', 'taxpayer_type', 'every company has a person type');
select is_empty(
  $$ select 1 from public.companies where taxpayer_type <> public.taxpayer_type_for_rfc(rfc) $$,
  'the companies that exist keep the person type their RFC tells'
);
select ok(
  has_column_privilege('authenticated', 'public.companies', 'taxpayer_type', 'select')
  and not has_column_privilege('authenticated', 'public.companies', 'taxpayer_type', 'update'),
  'members read the person type; nobody changes it by writing the table'
);
select throws_ok(
  $$ insert into public.companies (type, legal_name, rfc) values ('shipper', 'Sin normalizar', 'abc 123') $$,
  '23514', null, 'the column keeps the RFC normalized'
);

-- ---------------------------------------------------------------------------
-- register_company: any format
-- ---------------------------------------------------------------------------
set local role authenticated;

select tests.login(1);
select lives_ok(
  $$ select public.register_company(tests.payload('shipper', ' ext-123 456 ')) $$,
  'an RFC that is not in the format of the SAT is accepted'
);
select results_eq(
  $$ select rfc, taxpayer_type::text from tests.company(1) $$,
  $$ values ('EXT123456', 'fisica') $$,
  'normalized; without a person type, the length tells (not 12: física)'
);

select tests.login(2);
select throws_ok(
  $$ select public.register_company(tests.payload('shipper', 'ext123456')) $$,
  '23505', 'rfc already registered (companies_rfc_key)', 'it stays unique'
);
select lives_ok(
  $$ select public.register_company(tests.payload('shipper', 'XAXX010101000', '{"personType": "moral"}')) $$,
  'the generic RFC and a wrong check digit are no longer refused: the team reviews them'
);
select is((tests.company(2)).taxpayer_type::text, 'moral', 'the chosen person type wins over the length');

select tests.login(3);
select throws_ok(
  $$ select public.register_company(tests.payload('carrier', 'FOO', '{"personType": "empresa"}')) $$,
  '22023', 'personType must be moral or fisica', 'the person type is moral or fisica'
);
select throws_ok(
  $$ select public.register_company(tests.payload('carrier', 'FOO', '{"personType": "moral", "legalRepresentativeName": null}')) $$,
  '22023', 'legalRepresentativeName is required for a persona moral',
  'a persona moral names its legal representative, whatever its RFC'
);
select lives_ok(
  $$ select public.register_company(tests.payload('carrier', 'SAT970701NN3', '{"personType": "fisica", "legalRepresentativeName": null}')) $$,
  'a persona física with a 12-character RFC needs no legal representative'
);
select results_eq(
  $$ select rfc, taxpayer_type::text from tests.company(3) $$,
  $$ values ('SAT970701NN3', 'fisica') $$,
  'and is stored as física'
);
select is(
  public.company_missing_fields((tests.company(3)).id), '{}'::text[],
  'no fiscal field is missing for her: the representative is asked of a moral only'
);
select ok(
  not exists (
    select 1 from public.company_missing_requirements((tests.company(3)).id) where code = 'w7_articles'
  ),
  'a moral-only document does not apply to her'
);
select throws_ok(
  format(
    $$ select public.submit_document(%L, 'company', %L, 'x', null, null) $$,
    (select id from public.document_requirements where code = 'w7_articles'), (tests.company(3)).id
  ),
  '22023', 'requirement w7_articles does not apply to this taxpayer type',
  'and she cannot submit it'
);

select tests.login(4);
select lives_ok(
  $$ select public.register_company(tests.payload('carrier', 'FLETES-GDL-2026', '{"personType": "moral"}')) $$,
  'a persona moral with any RFC'
);
select ok(
  exists (
    select 1 from public.company_missing_requirements((tests.company(4)).id) where code = 'w7_articles'
  ),
  'gets the documents of a moral'
);

-- ---------------------------------------------------------------------------
-- create_company: any format, the length tells the person type
-- ---------------------------------------------------------------------------
select tests.login(5);
select lives_ok(
  $$ select public.create_company('Nueva', 'nw-u 010101 ab1') $$,
  'create_company accepts any RFC too'
);
select results_eq(
  $$ select rfc, taxpayer_type::text from tests.company(5) $$,
  $$ values ('NWU010101AB1', 'moral') $$,
  'normalized as register_company does, with the person type of its length'
);

select tests.login(6);
select throws_ok(
  $$ select public.register_company(tests.payload('shipper', repeat('Ñ', 31))) $$,
  '22023', 'invalid rfc', 'at most 30 characters'
);

select * from finish();
rollback;
