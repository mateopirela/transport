begin;

select plan(19);

-- ---------------------------------------------------------------------------
-- Fixtures (run as the owner role, bypassing RLS)
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, aud, role, instance_id)
values
  ('00000000-0000-0000-0000-0000000000a1', 'old-admin@cliente.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000a2', 'legal-rep@cliente.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000a3', 'platform-admin@plataforma.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000a4', 'logistica@plataforma.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');

insert into public.profiles (id, role)
values
  ('00000000-0000-0000-0000-0000000000a1', 'shipper'),
  ('00000000-0000-0000-0000-0000000000a2', 'shipper'),
  ('00000000-0000-0000-0000-0000000000a3', 'admin'),
  ('00000000-0000-0000-0000-0000000000a4', 'logistics')
on conflict (id) do update set role = excluded.role;

insert into public.companies (id, legal_name)
values ('00000000-0000-0000-0000-0000000000c1', 'Empresa Cliente SA de CV');

insert into public.client_members (company_id, user_id, role, status, permissions)
values (
  '00000000-0000-0000-0000-0000000000c1',
  '00000000-0000-0000-0000-0000000000a1',
  'owner',
  'active',
  '["publish_loads","accept_quotes","review_trips","view_payments","manage_team"]'::jsonb
);

insert into auth.sessions (id, user_id)
values
  (gen_random_uuid(), '00000000-0000-0000-0000-0000000000a1'),
  (gen_random_uuid(), '00000000-0000-0000-0000-0000000000a1');

-- ---------------------------------------------------------------------------
-- Structure and RLS
-- ---------------------------------------------------------------------------
select has_table('public', 'company_control_transfer_requests', 'transfer requests table exists');

select ok(
  (select c.relrowsecurity
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'company_control_transfer_requests'),
  'RLS is enabled on company_control_transfer_requests'
);

-- Direct writes are not allowed: transitions only through RPC
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);

select throws_ok(
  $$insert into public.company_control_transfer_requests (company_id, status)
    values ('00000000-0000-0000-0000-0000000000c1', 'approved')$$,
  null::char(5), null::text,
  'authenticated users cannot insert transfer requests directly'
);

-- ---------------------------------------------------------------------------
-- Request: independent of the previous admin's email/session
-- ---------------------------------------------------------------------------
select lives_ok(
  $$select set_config('test.request_id',
      public.request_company_control_transfer(
        '00000000-0000-0000-0000-0000000000c1'::uuid,
        'Representante Legal',
        'legal-rep@cliente.test',
        'transfers/identity.pdf',
        'transfers/power-of-attorney.pdf'
      )::text, false)$$,
  'legal representative can request a control transfer without the previous admin session'
);

reset role;

select is(
  (select status::text from public.company_control_transfer_requests
    where id = current_setting('test.request_id')::uuid),
  'pending',
  'new request starts as pending'
);

-- ---------------------------------------------------------------------------
-- Only a platform admin can verify and approve; the old email is not enough
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated","email":"old-admin@cliente.test"}', true);

select throws_ok(
  format($$select public.approve_company_control_transfer(%L::uuid)$$, current_setting('test.request_id')),
  null::char(5), null::text,
  'previous company admin cannot approve the transfer with their email'
);

select throws_ok(
  format($$select public.verify_company_control_transfer(%L::uuid)$$, current_setting('test.request_id')),
  null::char(5), null::text,
  'previous company admin cannot verify the transfer'
);

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}', true);

select throws_ok(
  format($$select public.approve_company_control_transfer(%L::uuid)$$, current_setting('test.request_id')),
  null::char(5), null::text,
  'logistics user cannot approve the transfer'
);

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);

select throws_ok(
  format($$select public.approve_company_control_transfer(%L::uuid)$$, current_setting('test.request_id')),
  null::char(5), null::text,
  'platform admin cannot approve a request that was not verified yet'
);

select lives_ok(
  format($$select public.verify_company_control_transfer(%L::uuid)$$, current_setting('test.request_id')),
  'platform admin can verify the request'
);

reset role;

select is(
  (select status::text from public.company_control_transfer_requests
    where id = current_setting('test.request_id')::uuid),
  'verified',
  'request is verified after admin review'
);

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);

select lives_ok(
  format($$select public.approve_company_control_transfer(%L::uuid)$$, current_setting('test.request_id')),
  'platform admin can approve a verified request'
);

reset role;

-- ---------------------------------------------------------------------------
-- Outcome: company keeps its data, control changes hands, old sessions die
-- ---------------------------------------------------------------------------
select is(
  (select status::text from public.company_control_transfer_requests
    where id = current_setting('test.request_id')::uuid),
  'approved',
  'request is approved'
);

select is(
  (select legal_name from public.companies
    where id = '00000000-0000-0000-0000-0000000000c1'),
  'Empresa Cliente SA de CV',
  'company keeps its data after the transfer'
);

select ok(
  exists (
    select 1 from public.client_members
     where company_id = '00000000-0000-0000-0000-0000000000c1'
       and user_id = '00000000-0000-0000-0000-0000000000a2'
       and status = 'active'
       and permissions ? 'manage_team'
  ),
  'legal representative becomes an active main admin with manage_team'
);

select ok(
  not exists (
    select 1 from public.client_members
     where company_id = '00000000-0000-0000-0000-0000000000c1'
       and user_id = '00000000-0000-0000-0000-0000000000a1'
       and status = 'active'
  ),
  'previous admin is no longer an active member'
);

select is(
  (select count(*)::int from auth.sessions
    where user_id = '00000000-0000-0000-0000-0000000000a1'),
  0,
  'previous admin sessions are invalidated'
);

select throws_ok(
  format($$select public.approve_company_control_transfer(%L::uuid)$$, current_setting('test.request_id')),
  null::char(5), null::text,
  'an already approved request cannot be approved again'
);

select * from finish();

rollback;