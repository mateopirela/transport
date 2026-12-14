-- AWS6 · Files in S3: storage_object_access answers with the RLS policies of
-- storage.objects (read and upload, other company, admin, anon, service role)
-- and writes nothing; storage_register_object_service is for the service role
-- only, applies the bucket limits and never takes over another user's row.
begin;
create extension if not exists pgtap with schema extensions;

select plan(28);

-- ---------------------------------------------------------------------------
-- Test helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create schema tests;
grant usage on schema tests to anon, authenticated, service_role;

create function tests.new_user(p_id uuid, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values (p_id, 'authenticated', 'authenticated', p_id || '@aws6.test',
          jsonb_build_object('role', p_role, 'phone', '+525500000000'), now(), now());
$$;

create function tests.login(p_id uuid)
returns void
language sql
as $$
  select set_config('request.jwt.claims',
    jsonb_build_object('sub', p_id, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;

create function tests.access(p_bucket text, p_name text, p_operation text)
returns text
language sql
as $$ select public.storage_object_access(p_bucket, p_name, p_operation) ->> 'result' $$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

-- Users a87…: 01 shipper Ana (company A), 02 shipper Beto (company B), 03 admin.
select tests.new_user('a8700000-0000-4000-8000-000000000001', 'shipper');
select tests.new_user('a8700000-0000-4000-8000-000000000002', 'shipper');
select tests.new_user('a8700000-0000-4000-8000-000000000003', 'shipper');

insert into public.companies (id, type, legal_name, rfc) values
  ('c8700000-0000-4000-8000-00000000000a', 'shipper', 'Envíos A SA de CV', 'EAA010101AB1'),
  ('c8700000-0000-4000-8000-00000000000b', 'shipper', 'Envíos B SA de CV', 'EBB020202CD2');
update public.profiles set company_id = 'c8700000-0000-4000-8000-00000000000a'
where id = 'a8700000-0000-4000-8000-000000000001';
update public.profiles set company_id = 'c8700000-0000-4000-8000-00000000000b'
where id = 'a8700000-0000-4000-8000-000000000002';
update public.profiles set role = 'admin' where id = 'a8700000-0000-4000-8000-000000000003';

-- Paths: {company}/company/{company}/{file}.pdf
-- A1 exists (registered below), A2 does not.
create function tests.path_a(p_file text)
returns text
language sql
immutable
as $$ select 'c8700000-0000-4000-8000-00000000000a/company/c8700000-0000-4000-8000-00000000000a/'
             || p_file || '.pdf' $$;
grant execute on function tests.path_a(text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
select ok(
  has_function_privilege('authenticated', 'public.storage_object_access(text, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.storage_object_access(text, text, text)', 'execute'),
  'signed-in users may ask about access; anon may not'
);
select ok(
  not (select prosecdef from pg_proc where oid = 'public.storage_object_access(text, text, text)'::regprocedure),
  'storage_object_access is security invoker, so the policies of storage.objects decide'
);
select ok(
  has_function_privilege('service_role', 'public.storage_register_object_service(text, text, uuid, bigint, text, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.storage_register_object_service(text, text, uuid, bigint, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.storage_register_object_service(text, text, uuid, bigint, text, text)', 'execute'),
  'only the service role registers objects'
);

-- ---------------------------------------------------------------------------
-- Register (service role)
-- ---------------------------------------------------------------------------
set local role service_role;
select tests.login('a8700000-0000-4000-8000-000000000001');
select throws_ok(
  $$ select public.storage_register_object_service('documents', tests.path_a('11111111-1111-4111-8111-111111111111'),
       'a8700000-0000-4000-8000-000000000001', 1000, 'application/pdf', 'e1') $$,
  '42501', null, 'the grant is not enough: the token must carry the service role'
);
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select is(
  public.storage_register_object_service('documents', tests.path_a('11111111-1111-4111-8111-111111111111'),
    'a8700000-0000-4000-8000-000000000001', 1000, 'Application/PDF', 'e1'),
  'registered', 'a file found in S3 gets its row'
);
select is(
  public.storage_register_object_service('documents', tests.path_a('11111111-1111-4111-8111-111111111111'),
    'a8700000-0000-4000-8000-000000000001', 1000, 'application/pdf', 'e1'),
  'exists', 'a retried confirmation by the same owner is idempotent'
);
select throws_ok(
  $$ select public.storage_register_object_service('documents', tests.path_a('11111111-1111-4111-8111-111111111111'),
       'a8700000-0000-4000-8000-000000000002', 1000, 'application/pdf', 'e2') $$,
  '42501', null, 'another user can never take over a registered object'
);
select is(
  public.storage_register_object_service('documents', tests.path_a('22222222-2222-4222-8222-222222222222'),
    'a8700000-0000-4000-8000-000000000001', 10485761, 'application/pdf', 'e3'),
  'too_large', 'the size limit of the bucket applies (10 MB for documents)'
);
select is(
  public.storage_register_object_service('documents', tests.path_a('22222222-2222-4222-8222-222222222222'),
    'a8700000-0000-4000-8000-000000000001', 1000, 'text/html', 'e3'),
  'type_not_allowed', 'the allowed types of the bucket apply'
);
select is(
  public.storage_register_object_service('no-such-bucket', 'x/y.pdf',
    'a8700000-0000-4000-8000-000000000001', 1000, 'application/pdf', 'e3'),
  'unknown_bucket', 'an unknown bucket is refused'
);
select throws_ok(
  $$ select public.storage_register_object_service('documents', tests.path_a('33333333-3333-4333-8333-333333333333'),
       'a8700000-0000-4000-8000-0000000000ff', 1000, 'application/pdf', 'e4') $$,
  '22023', null, 'the owner must be an existing account'
);
reset role;

select results_eq(
  $$ select owner_id, metadata ->> 'mimetype', (metadata ->> 'size')::bigint from storage.objects
     where bucket_id = 'documents' and name = tests.path_a('11111111-1111-4111-8111-111111111111') $$,
  $$ values ('a8700000-0000-4000-8000-000000000001'::text, 'application/pdf'::text, 1000::bigint) $$,
  'the row carries the owner and the metadata that submit_document reads'
);

-- ---------------------------------------------------------------------------
-- Access (each user with their own token)
-- ---------------------------------------------------------------------------
set local role authenticated;

select tests.login('a8700000-0000-4000-8000-000000000001');
select is(tests.access('documents', tests.path_a('11111111-1111-4111-8111-111111111111'), 'read'),
  'allowed', 'the company reads its own file');
select is(tests.access('documents', tests.path_a('44444444-4444-4444-8444-444444444444'), 'upload'),
  'allowed', 'the company may upload under its own folder');
select is(tests.access('documents', tests.path_a('11111111-1111-4111-8111-111111111111'), 'upload'),
  'exists', 'an upload to a registered path is a duplicate (files are never overwritten)');
select is(tests.access('documents', tests.path_a('44444444-4444-4444-8444-444444444444'), 'read'),
  'denied', 'a file that was never registered cannot be read');
select is(tests.access('documents', 'c8700000-0000-4000-8000-00000000000a/company/not-a-uuid/x.pdf', 'upload'),
  'denied', 'a path outside the shape of the policy is refused');
select is(tests.access('invoices', 'c8700000-0000-4000-8000-00000000000a/x.pdf', 'upload'),
  'denied', 'no client uploads to invoices (no insert policy)');
select is(tests.access('no-such-bucket', 'a/b.pdf', 'upload'), 'denied', 'an unknown bucket is refused');
select is(
  public.storage_object_access('documents', tests.path_a('11111111-1111-4111-8111-111111111111'), 'read') ->> 'user_id',
  'a8700000-0000-4000-8000-000000000001', 'the answer names the caller, taken from the verified token');
select throws_ok(
  $$ select public.storage_object_access('documents', 'a/b.pdf', 'delete') $$,
  '22023', null, 'only read and upload exist'
);

select tests.login('a8700000-0000-4000-8000-000000000002');
select is(tests.access('documents', tests.path_a('11111111-1111-4111-8111-111111111111'), 'read'),
  'denied', 'another company cannot read the file');
select is(tests.access('documents', tests.path_a('11111111-1111-4111-8111-111111111111'), 'upload'),
  'denied', 'another company learns nothing: denied, not exists');
select is(tests.access('documents', tests.path_a('55555555-5555-4555-8555-555555555555'), 'upload'),
  'denied', 'another company cannot upload into the folder');

select tests.login('a8700000-0000-4000-8000-000000000003');
select is(tests.access('documents', tests.path_a('11111111-1111-4111-8111-111111111111'), 'read'),
  'allowed', 'the admin reads any document (same as the select policy)');

select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select is(tests.access('documents', tests.path_a('11111111-1111-4111-8111-111111111111'), 'read'),
  'denied', 'a token without a user is denied');
reset role;

select is(
  (select count(*)::int from storage.objects where bucket_id = 'documents' and name like 'c8700000-%'),
  1, 'the upload probes left no row behind'
);

set local role anon;
select throws_ok(
  $$ select public.storage_object_access('documents', 'a/b.pdf', 'read') $$,
  '42501', null, 'anon cannot call it'
);
reset role;

select * from finish();
rollback;
