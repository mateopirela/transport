-- L1 · Equipo y permisos de Logística (L-D1, L-D7), base de datos:
--   * the identity: `logistics_employee` is a sign-up role that grants nothing
--     by itself; `logistics` is still only given by an admin; an employee has
--     no company;
--   * the tables (keys, staff, permissions): RLS, no client write, who reads
--     what (principal, admin, the employee's own row, everyone else nothing);
--   * has_logistics_permission: only an active employee with aal2 who holds the
--     key; false for the principal, a deactivated employee, other roles, an
--     unknown key; is_logistics() stays false for an employee;
--   * the invitation on D43: only the principal creates and revokes it; single
--     use, expiry, revoked, wrong account, inviter no longer principal; the
--     preview shows no company and no unit; create_invitation cannot mint it;
--   * the RPCs of the principal (permissions, limits, deactivate, reactivate,
--     team): nobody else, not the principal without aal2, not an employee,
--     with every permission, nor the admin; all audited;
--   * deactivating takes the permissions and ends the sessions at once;
--   * an employee without the role of the principal cannot call any RPC of
--     Logística that exists today, and reads nothing it opens.
-- The same roles against every table and RPC: supabase/seed-tests/security_matrix.
begin;
create extension if not exists pgtap with schema extensions;

select plan(217);

-- ---------------------------------------------------------------------------
-- Helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a9900000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'l1-' || p_n || '@l1.test', now(),
          case when p_role = 'operator' then '{"provisioned_by": "redeem-invitation"}'::jsonb end,
          jsonb_build_object('role', p_role, 'phone', '+525500000000', 'full_name', 'Prueba ' || p_n), now(), now());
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

-- Runs p_sql with no session (role anon).
create function tests.run_anon(p_sql text)
returns text
language plpgsql
as $$
declare
  v text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
  execute p_sql into v;
  execute 'reset role';
  return v;
exception
  when others then
    execute 'reset role';
    raise;
end;
$$;

-- Runs p_sql with the service role.
create function tests.run_service(p_sql text)
returns text
language plpgsql
as $$
declare
  v text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'service_role')::text, true);
  execute 'set local role service_role';
  execute p_sql into v;
  execute 'reset role';
  return v;
exception
  when others then
    execute 'reset role';
    raise;
end;
$$;

-- How many rows of p_sql user p_n sees.
create function tests.sees(p_n integer, p_sql text, p_aal text default 'aal2')
returns integer
language sql
as $$ select tests.run(p_n, format('select count(*) from (%s) x', p_sql), p_aal)::integer; $$;

-- Whether user p_n holds the permission, as the policies of later blocks ask it.
create function tests.has(p_n integer, p_perm text, p_aal text default 'aal2')
returns boolean
language sql
as $$ select tests.run(p_n, format('select public.has_logistics_permission(%L)', p_perm), p_aal)::boolean; $$;

create function tests.role_of(p_n integer)
returns text
language sql
as $$ select role::text from public.profiles where id = tests.id(p_n) $$;

-- Creates an invitation as the principal (user 1) and returns its token.
create function tests.invite(p_name text default null, p_hours integer default 168)
returns text
language sql
as $$
  select tests.run(1, format('select token from public.create_logistics_employee_invitation(%L, %s)', p_name, p_hours));
$$;

create function tests.accept(p_n integer, p_token text)
returns text
language sql
as $$ select tests.run(p_n, format('select public.accept_logistics_employee_invitation(%L)', p_token)); $$;

create table tests.vals (name text primary key, id uuid);
grant select, insert on tests.vals to authenticated;

create function tests.val(p_name text)
returns uuid
language sql
stable
as $$ select id from tests.vals where name = p_name $$;

-- Runs p_sql as user p_n and keeps the id it returns.
create function tests.keep(p_name text, p_n integer, p_sql text)
returns void
language sql
as $$ insert into tests.vals values (p_name, tests.run(p_n, p_sql)::uuid); $$;

create function tests.payload()
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'origin', jsonb_build_object('address', 'Av. Constitución 100', 'city', 'Monterrey', 'state', 'Nuevo León',
                                 'lat', 25.6866, 'lng', -100.3161),
    'destination', jsonb_build_object('address', 'Blvd. Venustiano Carranza 200', 'city', 'Saltillo',
                                      'state', 'Coahuila', 'lat', 25.4383, 'lng', -100.9737),
    'pickupWindow', jsonb_build_object('start', now() + interval '1 day', 'end', now() + interval '1 day 4 hours'),
    'deliveryWindow', jsonb_build_object('start', now() + interval '2 days', 'end', now() + interval '2 days 6 hours'),
    'cargoType', 'palletized', 'description', 'Tarimas L1', 'weightKg', 8000, 'unitType', 'dry_van',
    'specialRequirements', jsonb_build_array(), 'proposedPriceCents', 1150000
  );
$$;

grant execute on all functions in schema tests to authenticated, anon, service_role;
grant usage on schema tests to service_role;

-- ---------------------------------------------------------------------------
-- Fixtures: 1 P principal (JP) · 2 A employee with permissions · 3 B employee
-- to deactivate · 4 C employee without permissions · 5 N signed up as employee,
-- never invited · 6 S client · 7 M Gerente · 8 Z admin · 9 O operator ·
-- 10 Q second principal · 11 U employee whose email is not confirmed
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'logistics_employee'), (3, 'logistics_employee'), (4, 'logistics_employee'),
  (5, 'logistics_employee'), (6, 'shipper'), (7, 'manager'), (8, 'shipper'), (9, 'operator'),
  (10, 'shipper'), (11, 'logistics_employee')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper'
where id in (tests.id(1), tests.id(10));
update public.profiles set role = 'admin' where id = tests.id(8);
update auth.users set email_confirmed_at = null where id = tests.id(11);

insert into public.companies (id, type, legal_name, rfc, status) values
  ('c9900000-0000-4000-8000-000000000006', 'shipper', 'Envíos L1 SA de CV', 'EWD050505GH5', 'approved'),
  ('c9900000-0000-4000-8000-000000000007', 'carrier', 'Fletes L1 SA de CV', 'FWD040404CD4', 'approved');
update public.profiles p set company_id = ('c9900000-0000-4000-8000-' || right(p.id::text, 12))::uuid
where p.id in (tests.id(6), tests.id(7));

insert into public.vehicles (id, company_id, kind, plate, unit_type, capacity_kg) values
  ('e9900000-0000-4000-8000-000000000001', 'c9900000-0000-4000-8000-000000000007', 'rigid', 'HL18301', 'dry_van', 30000);
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
select v.company_id, r.id, 'vehicle', v.id, v.company_id || '/vehicle/' || v.id || '/' || gen_random_uuid() || '.pdf',
       'approved', case when r.requires_expiry then now() + interval '1 year' end
from public.vehicles v cross join public.document_requirements r
where v.id = 'e9900000-0000-4000-8000-000000000001'
  and r.owner_type = 'vehicle' and r.is_required and r.archived_at is null;

-- A brokered load with a quote, approved by its client, and an offer on it:
-- what Logística reads and runs today.
select tests.keep('bl', 6, 'select public.request_brokered_load(tests.payload(), null)');
select tests.run(1, 'select public.admin_quote_brokered_load(tests.val(''bl''), 1200000, 1080000)');
select tests.run(6, 'select public.approve_brokered_quote(tests.val(''bl''), 1200000)');
select tests.keep('offer', 7,
  'select public.make_offer(tests.val(''bl''), 1110000, null, ''e9900000-0000-4000-8000-000000000001'')');

-- ---------------------------------------------------------------------------
-- The identity
-- ---------------------------------------------------------------------------
select ok(
  'logistics_employee' = any (enum_range(null::public.user_role)::text[])
  and 'logistics_employee' = any (enum_range(null::public.invitation_kind)::text[]),
  'the employee role and the invitation kind exist'
);
select is(tests.role_of(2), 'logistics_employee', 'an account can sign up with the employee role');
select throws_ok($$ select tests.new_user(99, 'logistics') $$, '22023', null, 'nobody signs up as the principal');
select throws_ok($$ select tests.new_user(99, 'admin') $$, '22023', null, 'nor as admin');
select throws_ok(
  $$ update public.profiles set company_id = 'c9900000-0000-4000-8000-000000000006' where id = tests.id(2) $$,
  '23514', null, 'an employee never belongs to a company'
);
select throws_ok(
  $$ select tests.run(8, 'select public.admin_set_logistics(tests.id(2), true)') $$,
  '55000', null, 'an admin cannot turn an employee into the principal: the role is not one that can be logistics'
);
select ok(
  not has_column_privilege('authenticated', 'public.profiles', 'role', 'update'),
  'no client writes its own role (an account cannot promote itself to employee or principal)'
);
select is(
  tests.run(2, 'select public.is_logistics()'), 'false',
  'is_logistics() is false for an employee: the principal keeps its meaning'
);
select is(tests.run(1, 'select public.is_logistics()'), 'true', 'and true for the principal, as before');

-- ---------------------------------------------------------------------------
-- Keys and tables: closed list, RLS, no client write
-- ---------------------------------------------------------------------------
select set_eq(
  $$ select perm from public.logistics_permission_keys $$,
  array['home.view', 'loads.view', 'loads.quote', 'loads.edit_rate', 'loads.publish', 'offers.respond',
        'loads.cancel', 'loads.assign', 'margin.view', 'trips.view', 'trips.cancel', 'trips.chats',
        'trips.coverage', 'directory.view', 'directory.verify', 'directory.invite', 'notifications.view',
        'finance.view', 'finance.record', 'finance.expenses', 'finance.authorize'],
  'the keys of the plan (the proposed margin.view, and those of Finanzas: M1b)'
);
select is_empty(
  $$ select perm from public.logistics_permission_keys
     where perm like 'team.%' or perm like 'payments.%' or perm like '%margin_approve%' $$,
  'the non-delegable functions have no key: team, inviting employees, margin approval'
);
select ok(
  (select bool_and(c.relrowsecurity) from pg_class c
   where c.oid in ('public.logistics_permission_keys'::regclass, 'public.logistics_staff'::regclass,
                   'public.logistics_permissions'::regclass)),
  'the three tables have RLS'
);
select ok(
  not has_table_privilege('authenticated', 'public.logistics_staff', 'insert, update, delete, truncate')
  and not has_table_privilege('authenticated', 'public.logistics_permissions', 'insert, update, delete, truncate')
  and not has_table_privilege('authenticated', 'public.logistics_permission_keys', 'insert, update, delete, truncate')
  and not has_table_privilege('anon', 'public.logistics_staff', 'select')
  and not has_table_privilege('anon', 'public.logistics_permissions', 'select')
  and not has_table_privilege('anon', 'public.logistics_permission_keys', 'select'),
  'clients never write the tables and anon never reads them'
);
select throws_ok(
  $$ insert into public.logistics_staff (user_id) values (tests.id(6)) $$,
  '23514', null, 'only a logistics_employee account can be on the team'
);
select throws_ok(
  $$ insert into public.logistics_permissions (user_id, perm) values (tests.id(2), 'team.manage') $$,
  '23503', null, 'a permission outside the list cannot be stored'
);

-- ---------------------------------------------------------------------------
-- The invitation of an employee (D43)
-- ---------------------------------------------------------------------------
select throws_ok(
  format($q$ select tests.run(%s, 'select token from public.create_logistics_employee_invitation()') $q$, n),
  '42501', null, label || ' cannot invite an employee'
)
from (values (2, 'an employee'), (6, 'a client'), (7, 'a Gerente'), (8, 'the admin'), (9, 'an operator'),
             (5, 'an account that signed up as employee')) x (n, label);
select throws_ok(
  $$ select tests.run(1, 'select token from public.create_logistics_employee_invitation()', 'aal1') $$,
  '42501', null, 'the principal needs the second factor to invite'
);
select throws_ok(
  $$ select tests.run_anon('select token from public.create_logistics_employee_invitation()') $$,
  '42501', null, 'anon cannot invite'
);
select throws_ok(
  $$ select tests.run(1, 'select token from public.create_logistics_employee_invitation(null, 0)') $$,
  '22023', null, 'the expiry must be at least an hour'
);
select throws_ok(
  $$ select tests.run(1, 'select token from public.create_logistics_employee_invitation(null, 721)') $$,
  '22023', null, 'and at most 720 hours'
);
select throws_ok(
  $$ select tests.run(7, 'select invitation_id from public.create_invitation(''logistics_employee'', ''{}'')') $$,
  '22023', null, 'create_invitation cannot mint the kind: a Gerente is refused'
);
select throws_ok(
  $$ select tests.run(1, 'select invitation_id from public.create_invitation(''logistics_employee'', ''{}'')') $$,
  '42501', null, 'nor the principal through it: it is for the staff of a carrier'
);
select throws_ok(
  $$ insert into public.invitations (company_id, kind, business_unit_ids, token_hash, expires_at, created_by)
     values ('c9900000-0000-4000-8000-000000000007', 'logistics_employee', '{}', sha256('x'::bytea), now() + interval '1 day', tests.id(1)) $$,
  '23514', null, 'an employee link with a company violates the shape'
);
select throws_ok(
  $$ insert into public.invitations (company_id, kind, business_unit_ids, token_hash, expires_at, created_by)
     values (null, 'coordinator', '{}', sha256('y'::bytea), now() + interval '1 day', null) $$,
  '23514', null, 'and a link of any other kind without a company is refused'
);
select throws_ok(
  $$ insert into public.invitations (company_id, kind, business_unit_ids, token_hash, expires_at, created_by)
     values (null, 'logistics_employee', '{}', sha256('z'::bytea), now() + interval '1 day', tests.id(6)) $$,
  '42501', null, 'only an account with the principal role can be the creator of the link'
);

create table tests.tokens (name text primary key, val text);
grant select, insert on tests.tokens to authenticated;
insert into tests.tokens values ('t_a', tests.invite('Ana Empleada')), ('t_b', tests.invite()), ('t_c', tests.invite()),
  ('t_expired', tests.invite()), ('t_revoked', tests.invite()), ('t_u', tests.invite()), ('t_inviter', tests.invite());
select is(
  (select count(*)::integer from public.invitations where kind = 'logistics_employee' and company_id is null),
  7, 'the principal creates links: no company, no units'
);
select is(
  (select char_length(val) from tests.tokens where name = 't_a'), 43, 'the token has 43 characters (256 bits)'
);
select ok(
  not exists (select 1 from public.invitations i join tests.tokens v on v.val = encode(i.token_hash, 'hex')),
  'the token is not stored as is'
);
select is(
  (select count(*)::integer from public.invitations i
   where i.token_hash = public.invitation_token_hash((select val from tests.tokens where name = 't_a'))),
  1, 'only its SHA-256 is stored'
);
select results_eq(
  $$ select actor_id, action, table_name from public.audit_log
     where table_name = 'invitations' and new_data ->> 'kind' = 'logistics_employee' and new_data ->> 'invitee_name' = 'Ana Empleada' $$,
  $$ values (tests.id(1), 'insert', 'invitations') $$,
  'creating a link is in the audit log'
);
update public.invitations set expires_at = now() - interval '1 minute'
where token_hash = public.invitation_token_hash((select val from tests.tokens where name = 't_expired'));
select lives_ok(
  $$ select tests.run(1, format('select public.revoke_logistics_employee_invitation(%L)',
     (select id from public.invitations where token_hash = public.invitation_token_hash((select val from tests.tokens where name = 't_revoked'))))) $$,
  'the principal revokes a pending link'
);
select throws_ok(
  $$ select tests.run(1, format('select public.revoke_logistics_employee_invitation(%L)',
     (select id from public.invitations where token_hash = public.invitation_token_hash((select val from tests.tokens where name = 't_revoked'))))) $$,
  '22023', null, 'but not twice'
);
select throws_ok(
  format($q$ select tests.run(%s, format('select public.revoke_logistics_employee_invitation(%%L)',
     (select id from public.invitations where token_hash = public.invitation_token_hash((select val from tests.tokens where name = 't_b'))))) $q$, n),
  '42501', null, label || ' cannot revoke a link'
)
from (values (2, 'an employee'), (6, 'a client'), (7, 'a Gerente'), (8, 'the admin')) x (n, label);

-- The generic revoke_invitation matches company and units: an employee link has
-- neither, and an account without a company has neither either. It must not
-- let anyone (not even the principal) revoke this kind through it.
select throws_ok(
  format($q$ select tests.run(%s, format('select public.revoke_invitation(%%L)',
     (select id from public.invitations where token_hash = public.invitation_token_hash((select val from tests.tokens where name = 't_b'))))) $q$, n),
  '42501', 'invitation not found', label || ' cannot revoke an employee link with the generic RPC'
)
from (values (1, 'the principal'), (2, 'an employee'), (3, 'another employee'), (4, 'a third employee'),
             (5, 'an account that signed up as employee'), (6, 'a client'), (7, 'a Gerente'), (8, 'the admin'),
             (9, 'an operator')) x (n, label);
select throws_ok(
  $$ select tests.run_anon(format('select public.revoke_invitation(%L)',
     (select id from public.invitations where token_hash = public.invitation_token_hash((select val from tests.tokens where name = 't_b'))))) $$,
  '42501', null, 'anon cannot either'
);
select is(
  (select revoked_at from public.invitations where token_hash = public.invitation_token_hash((select val from tests.tokens where name = 't_b'))),
  null::timestamptz, 'and the link is still pending'
);

-- The preview, for whoever holds the token.
select results_eq(
  $$ select kind::text, company_legal_name, business_unit_names, inviter_name, invitee_name, invitee_phone
     from public.invitation_preview((select val from tests.tokens where name = 't_a')) $$,
  $$ values ('logistics_employee', null::text, '{}'::text[], 'Prueba 1', 'Ana Empleada', null::text) $$,
  'the preview names the inviter and the invitee, no company, no unit, no id'
);
select throws_ok(
  $$ select * from public.invitation_preview((select val from tests.tokens where name = 't_expired')) $$,
  '22023', 'invalid or expired invitation', 'an expired link has no preview'
);
select throws_ok(
  $$ select * from public.invitation_preview((select val from tests.tokens where name = 't_revoked')) $$,
  '22023', 'invalid or expired invitation', 'nor a revoked one'
);
select throws_ok(
  $$ select * from public.invitation_preview(repeat('A', 43)) $$,
  '22023', 'invalid or expired invitation', 'nor an unknown token'
);
select lives_ok(
  $$ select tests.run_anon(format('select kind::text from public.invitation_preview(%L)', (select val from tests.tokens where name = 't_a'))) $$,
  'anon opens the preview with the token'
);

-- Redeeming it.
select throws_ok(
  format($q$ select tests.accept(%s, (select val from tests.tokens where name = 't_a')) $q$, n),
  '42501', null, label || ' cannot redeem a link: it is not an employee account'
)
from (values (6, 'a client'), (7, 'a Gerente'), (8, 'the admin'), (1, 'the principal'), (9, 'an operator')) x (n, label);
select throws_ok(
  $$ select tests.run_anon(format('select public.accept_logistics_employee_invitation(%L)', (select val from tests.tokens where name = 't_a'))) $$,
  '42501', null, 'anon cannot redeem a link'
);
select throws_ok(
  $$ select tests.accept(11, (select val from tests.tokens where name = 't_u')) $$,
  '42501', 'email not confirmed', 'an account with an unconfirmed email cannot redeem'
);
select throws_ok(
  $$ select tests.accept(2, (select val from tests.tokens where name = 't_expired')) $$,
  '22023', 'invalid or expired invitation', 'an expired link does not serve'
);
select throws_ok(
  $$ select tests.accept(2, (select val from tests.tokens where name = 't_revoked')) $$,
  '22023', 'invalid or expired invitation', 'nor a revoked one'
);
select throws_ok(
  $$ select tests.accept(2, repeat('B', 43)) $$,
  '22023', 'invalid or expired invitation', 'nor an unknown token'
);
select throws_ok(
  $$ select tests.accept(2, 'short') $$,
  '22023', 'invalid or expired invitation', 'nor a malformed one'
);
select throws_ok(
  $$ select tests.run(6, format('select public.accept_coordinator_invitation(%L)', (select val from tests.tokens where name = 't_a'))) $$,
  '42501', null, 'the coordinator redemption does not take it'
);
select throws_ok(
  $$ select tests.run_service(format('select kind::text from public.redeem_operator_invitation_service(%L, %L)', (select val from tests.tokens where name = 't_a'), tests.id(9))) $$,
  '22023', 'invalid or expired invitation', 'the operator redemption (service role) does not take it either'
);
select is(
  (select count(*)::integer from public.logistics_staff), 0, 'nothing joined the team with those attempts'
);

select is(tests.accept(2, (select val from tests.tokens where name = 't_a')), tests.id(2)::text, 'an employee account redeems the link');
select results_eq(
  $$ select active, invited_by, rate_change_limit_cents, min_margin_cents from public.logistics_staff where user_id = tests.id(2) $$,
  $$ values (true, tests.id(1), 0::bigint, null::bigint) $$,
  'it joins active, invited by the principal, with no limits'
);
select is(
  (select count(*)::integer from public.logistics_permissions where user_id = tests.id(2)), 0,
  'and with no permission'
);
select ok(
  (select accepted_at is not null and accepted_by = tests.id(2) from public.invitations
   where token_hash = public.invitation_token_hash((select val from tests.tokens where name = 't_a'))),
  'the link is marked used by that account'
);
select throws_ok(
  $$ select tests.accept(3, (select val from tests.tokens where name = 't_a')) $$,
  '22023', 'invalid or expired invitation', 'a used link serves nobody else (single use)'
);
select throws_ok(
  $$ select tests.accept(2, (select val from tests.tokens where name = 't_b')) $$,
  '42501', 'account already belongs to the team', 'one account per employee: a second link does not add it again'
);
select throws_ok(
  $$ select * from public.invitation_preview((select val from tests.tokens where name = 't_a')) $$,
  '22023', 'invalid or expired invitation', 'a used link has no preview'
);
select results_eq(
  $$ select actor_id, action, table_name from public.audit_log where table_name = 'logistics_staff' and record_id = tests.id(2) $$,
  $$ values (tests.id(2), 'insert', 'logistics_staff') $$,
  'joining the team is in the audit log'
);

-- The principal who invited is no longer the principal: the link dies.
update public.profiles set role = 'shipper', role_before_logistics = null where id = tests.id(10);
update public.invitations set created_by = tests.id(10)
where token_hash = public.invitation_token_hash((select val from tests.tokens where name = 't_inviter'));
select throws_ok(
  $$ select tests.accept(3, (select val from tests.tokens where name = 't_inviter')) $$,
  '22023', 'invalid or expired invitation', 'a link whose inviter lost the principal role does not serve'
);
select throws_ok(
  $$ select * from public.invitation_preview((select val from tests.tokens where name = 't_inviter')) $$,
  '22023', 'invalid or expired invitation', 'and has no preview'
);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(10);

select tests.accept(3, (select val from tests.tokens where name = 't_b'));
select tests.accept(4, (select val from tests.tokens where name = 't_c'));
select is(
  (select count(*)::integer from public.logistics_staff), 3, 'three employees on the team (A, B, C)'
);

-- ---------------------------------------------------------------------------
-- Permissions of an employee
-- ---------------------------------------------------------------------------
select is(tests.has(2, 'loads.view'), false, 'an employee without permission holds none');
select lives_ok(
  $$ select tests.run(1, format('select public.set_logistics_employee_permissions(%L, %L)', tests.id(2),
     '{loads.view,loads.quote,trips.view,notifications.view,loads.view}'::text[])) $$,
  'the principal sets the permissions of an employee (a repeated key is fine)'
);
select set_eq(
  $$ select perm from public.logistics_permissions where user_id = tests.id(2) $$,
  array['loads.view', 'loads.quote', 'trips.view', 'notifications.view'],
  'they are stored once each'
);
select lives_ok(
  $$ select tests.run(1, format('select public.set_logistics_employee_permissions(%L, %L)', tests.id(3), '{loads.view,trips.chats}'::text[])) $$,
  'and those of another employee'
);
select is(tests.has(2, 'loads.view'), true, 'the employee holds a key they were given');
select is(tests.has(2, 'trips.view'), true, 'and another');
select is(tests.has(2, 'loads.cancel'), false, 'but not one they were not given');
select is(tests.has(2, 'loads.view', 'aal1'), false, 'not without the second factor (L-D7)');
select is(tests.has(2, 'no.such_key'), false, 'an unknown key is never held');
select is(tests.has(2, null), false, 'nor a null one');
select is(tests.has(1, 'loads.view'), false, 'the principal passes through is_logistics(), not through the helper');
select is(tests.has(6, 'loads.view'), false, 'a client holds none');
select is(tests.has(7, 'loads.view'), false, 'a Gerente holds none');
select is(tests.has(8, 'loads.view'), false, 'the admin holds none (it has its own path)');
select is(tests.has(9, 'loads.view'), false, 'an operator holds none');
select is(tests.has(5, 'loads.view'), false, 'an account that signed up as employee and never redeemed a link holds none');
select is(tests.has(4, 'loads.view'), false, 'nor an employee with no permission given');
select throws_ok($$ select tests.run_anon('select public.has_logistics_permission(''loads.view'')') $$, '42501', null, 'anon cannot call the helper');
select ok(
  has_function_privilege('authenticated', 'public.has_logistics_permission(text)', 'execute')
  and not has_function_privilege('anon', 'public.has_logistics_permission(text)', 'execute'),
  'the helper is callable by policies (authenticated) and closed to anon'
);

select lives_ok(
  $$ select tests.run(1, format('select public.set_logistics_employee_permissions(%L, %L)', tests.id(2), '{loads.view,trips.view}'::text[])) $$,
  'setting the set again replaces it'
);
select set_eq(
  $$ select perm from public.logistics_permissions where user_id = tests.id(2) $$,
  array['loads.view', 'trips.view'], 'the ones left out are taken'
);
select is(tests.has(2, 'loads.quote'), false, 'and no longer held');
select lives_ok(
  $$ select tests.run(1, format('select public.set_logistics_employee_permissions(%L, ''{}'')', tests.id(2))) $$,
  'an empty set takes them all'
);
select is(
  (select count(*)::integer from public.logistics_permissions where user_id = tests.id(2)), 0, 'none left'
);
select tests.run(1, format('select public.set_logistics_employee_permissions(%L, %L)', tests.id(2),
  '{loads.view,loads.quote,loads.edit_rate,loads.publish,offers.respond,loads.cancel,loads.assign,margin.view,trips.view,trips.cancel,trips.chats,trips.coverage,directory.view,directory.verify,directory.invite,notifications.view,home.view}'::text[]));
select is(
  (select count(*)::integer from public.logistics_permissions where user_id = tests.id(2)), 17, 'an employee can hold every key'
);

-- Nobody else administers the team, not even an employee with every key.
select throws_ok(
  format($q$ select tests.run(%s, format('select public.set_logistics_employee_permissions(%%L, %%L)', tests.id(4), '{loads.view}'::text[])) $q$, n),
  '42501', null, label || ' cannot change permissions'
)
from (values (2, 'an employee with every permission'), (3, 'another employee'), (4, 'an employee on their own account'),
             (5, 'an account that signed up as employee'), (6, 'a client'), (7, 'a Gerente'), (8, 'the admin'),
             (9, 'an operator')) x (n, label);
select throws_ok(
  $$ select tests.run(1, format('select public.set_logistics_employee_permissions(%L, %L)', tests.id(4), '{loads.view}'::text[]), 'aal1') $$,
  '42501', null, 'the principal needs the second factor to change permissions'
);
select throws_ok(
  $$ select tests.run_anon(format('select public.set_logistics_employee_permissions(%L, %L)', tests.id(4), '{loads.view}'::text[])) $$,
  '42501', null, 'anon cannot'
);
select throws_ok(
  $$ select tests.run(1, format('select public.set_logistics_employee_permissions(%L, %L)', tests.id(4), '{loads.view,team.manage}'::text[])) $$,
  '22023', 'unknown logistics permission', 'a key outside the list is refused (nothing non-delegable can be given)'
);
select is(
  (select count(*)::integer from public.logistics_permissions where user_id = tests.id(4)), 0, 'and nothing was stored'
);
select throws_ok(
  $$ select tests.run(1, format('select public.set_logistics_employee_permissions(%L, null)', tests.id(4))) $$,
  '22023', null, 'the set is required'
);
select throws_ok(
  $$ select tests.run(1, format('select public.set_logistics_employee_permissions(%L, %L)', tests.id(6), '{loads.view}'::text[])) $$,
  'P0002', 'employee not found', 'a client is not an employee'
);
select throws_ok(
  $$ select tests.run(1, format('select public.set_logistics_employee_permissions(%L, %L)', tests.id(5), '{loads.view}'::text[])) $$,
  'P0002', 'employee not found', 'nor an account that never redeemed a link'
);
select throws_ok(
  $$ select tests.run(1, 'select public.set_logistics_employee_permissions(gen_random_uuid(), ''{loads.view}'')') $$,
  'P0002', 'employee not found', 'nor an unknown account'
);
select results_eq(
  $$ select actor_id, action, old_data -> 'permissions', new_data -> 'permissions'
     from public.audit_log
     where table_name = 'logistics_permissions' and record_id = tests.id(2)
       and old_data -> 'permissions' = '[]'::jsonb and new_data -> 'permissions' = '["loads.quote", "loads.view", "notifications.view", "trips.view"]'::jsonb
     order by occurred_at, id limit 1 $$,
  $$ values (tests.id(1), 'update', '[]'::jsonb, '["loads.quote", "loads.view", "notifications.view", "trips.view"]'::jsonb) $$,
  'a change of permissions is in the audit log with the set before and after'
);

-- Limits.
select lives_ok(
  $$ select tests.run(1, format('select public.set_logistics_employee_limits(%L, 500000, 20000)', tests.id(2))) $$,
  'the principal sets the limits of an employee'
);
select results_eq(
  $$ select rate_change_limit_cents, min_margin_cents from public.logistics_staff where user_id = tests.id(2) $$,
  $$ values (500000::bigint, 20000::bigint) $$, 'they are stored'
);
select lives_ok(
  $$ select tests.run(1, format('select public.set_logistics_employee_limits(%L, 0, null)', tests.id(2))) $$,
  'the minimum margin can go back to the global one (null)'
);
select throws_ok(
  $$ select tests.run(1, format('select public.set_logistics_employee_limits(%L, -1, null)', tests.id(2))) $$,
  '22023', null, 'a negative rate limit is refused'
);
select throws_ok(
  $$ select tests.run(1, format('select public.set_logistics_employee_limits(%L, 0, -5)', tests.id(2))) $$,
  '22023', null, 'and a negative margin'
);
select throws_ok(
  format($q$ select tests.run(%s, format('select public.set_logistics_employee_limits(%%L, 999999999, 0)', tests.id(2))) $q$, n),
  '42501', null, label || ' cannot change limits'
)
from (values (2, 'an employee on their own account'), (3, 'another employee'), (6, 'a client'), (7, 'a Gerente'), (8, 'the admin')) x (n, label);
select throws_ok(
  $$ select tests.run(1, format('select public.set_logistics_employee_limits(%L, 0, null)', tests.id(2)), 'aal1') $$,
  '42501', null, 'the principal needs the second factor for limits'
);

-- ---------------------------------------------------------------------------
-- Who reads the tables
-- ---------------------------------------------------------------------------
select is(tests.sees(1, 'select 1 from public.logistics_staff'), 3, 'the principal reads the whole team');
select is(tests.sees(1, 'select 1 from public.logistics_permissions'), 19, 'and every permission');
select is(tests.sees(1, 'select 1 from public.logistics_permission_keys'), 21, 'and the keys');
select is(tests.sees(8, 'select 1 from public.logistics_staff'), 3, 'the admin reads the team (no write)');
select is(tests.sees(2, 'select 1 from public.logistics_staff'), 1, 'an employee reads only their own row');
select is(tests.sees(2, 'select 1 from public.logistics_permissions'), 17, 'and only their own permissions');
select is(tests.sees(2, 'select 1 from public.logistics_staff', 'aal1'), 0, 'not without the second factor');
select is(tests.sees(2, 'select 1 from public.logistics_permission_keys'), 0, 'an employee reads no key list');
select is(tests.sees(3, 'select 1 from public.logistics_permissions where user_id = ' || quote_literal(tests.id(2))), 0,
  'an employee does not read another one''s permissions');
select is(tests.sees(1, 'select 1 from public.logistics_staff', 'aal1'), 0, 'the principal without aal2 reads nothing');
select is(tests.sees(5, 'select 1 from public.logistics_staff'), 0, 'an account that signed up as employee reads nothing');
select is(tests.sees(6, 'select 1 from public.logistics_staff') + tests.sees(6, 'select 1 from public.logistics_permissions')
  + tests.sees(6, 'select 1 from public.logistics_permission_keys'), 0, 'a client reads nothing');
select is(tests.sees(7, 'select 1 from public.logistics_staff') + tests.sees(7, 'select 1 from public.logistics_permissions')
  + tests.sees(7, 'select 1 from public.logistics_permission_keys'), 0, 'a Gerente reads nothing');
select is(tests.sees(9, 'select 1 from public.logistics_staff') + tests.sees(9, 'select 1 from public.logistics_permissions'), 0,
  'an operator reads nothing');
select throws_ok($$ select tests.run_anon('select count(*) from public.logistics_staff') $$, '42501', null, 'anon cannot read the team');
select throws_ok(
  $$ select tests.run(1, 'insert into public.logistics_permissions (user_id, perm) values (tests.id(4), ''loads.view'')') $$,
  '42501', null, 'not even the principal writes the table directly: only the RPCs'
);
select throws_ok(
  $$ select tests.run(2, 'update public.logistics_staff set rate_change_limit_cents = 99999999 where user_id = tests.id(2)') $$,
  '42501', null, 'an employee cannot raise their own limit'
);

-- The invitations: the principal reads the links of employees, nobody else.
select is(
  tests.sees(1, 'select 1 from public.invitations where kind = ''logistics_employee'''), 7,
  'the principal reads the links of employees'
);
select is(
  tests.sees(2, 'select 1 from public.invitations') + tests.sees(6, 'select 1 from public.invitations')
  + tests.sees(7, 'select 1 from public.invitations where kind = ''logistics_employee'''), 0,
  'an employee, a client and a Gerente read none'
);
select throws_ok(
  $$ select tests.run(1, 'select token_hash from public.invitations') $$,
  '42501', null, 'nobody reads the token hash'
);

-- ---------------------------------------------------------------------------
-- The team, for the screen of the principal
-- ---------------------------------------------------------------------------
select is(
  tests.run(1, 'select count(*) from public.logistics_team()')::integer, 3, 'the principal reads the team with names and contact'
);
select is(
  tests.run(1, 'select email from public.logistics_team() where user_id = tests.id(3)'), 'l1-3@l1.test',
  'with the email'
);
select is(
  tests.run(1, 'select cardinality(permissions) from public.logistics_team() where user_id = tests.id(3)')::integer, 2,
  'and the permissions of each'
);
select throws_ok(
  format($q$ select tests.run(%s, 'select count(*) from public.logistics_team()') $q$, n),
  '42501', null, label || ' cannot read the team through the RPC'
)
from (values (2, 'an employee'), (6, 'a client'), (7, 'a Gerente'), (8, 'the admin'), (9, 'an operator')) x (n, label);
select throws_ok(
  $$ select tests.run(1, 'select count(*) from public.logistics_team()', 'aal1') $$,
  '42501', null, 'the principal needs the second factor'
);

-- ---------------------------------------------------------------------------
-- Recipients of a notice
-- ---------------------------------------------------------------------------
select set_eq(
  $$ select public.logistics_recipients('loads.view') $$,
  $$ select id from public.profiles where role = 'logistics' union values (tests.id(2)), (tests.id(3)) $$,
  'the principals and the active employees with loads.view'
);
select set_eq(
  $$ select public.logistics_recipients('trips.chats') $$,
  $$ select id from public.profiles where role = 'logistics' union values (tests.id(2)), (tests.id(3)) $$,
  'and with trips.chats'
);
select set_eq(
  $$ select public.logistics_recipients('directory.verify') $$,
  $$ select id from public.profiles where role = 'logistics' union values (tests.id(2)) $$,
  'only those who hold the one asked'
);
select throws_ok($$ select public.logistics_recipients('no.such_key') $$, '22023', null, 'an unknown key is an error, not an empty list');
select ok(
  not has_function_privilege('authenticated', 'public.logistics_recipients(text)', 'execute')
  and not has_function_privilege('anon', 'public.logistics_recipients(text)', 'execute')
  and not has_function_privilege('service_role', 'public.logistics_recipients(text)', 'execute'),
  'no API role calls it: the triggers of the other blocks do, as their owner'
);

-- ---------------------------------------------------------------------------
-- Deactivating
-- ---------------------------------------------------------------------------
insert into auth.sessions (id, user_id, created_at, updated_at)
values (gen_random_uuid(), tests.id(3), now(), now()), (gen_random_uuid(), tests.id(3), now(), now()),
       (gen_random_uuid(), tests.id(2), now(), now());
insert into auth.refresh_tokens (token, user_id, revoked, created_at, updated_at)
values ('l1-token-b', tests.id(3)::text, false, now(), now()), ('l1-token-a', tests.id(2)::text, false, now(), now());
select is(tests.has(3, 'trips.chats'), true, 'before: B holds a permission');

select throws_ok(
  format($q$ select tests.run(%s, format('select public.deactivate_logistics_employee(%%L)', tests.id(3))) $q$, n),
  '42501', null, label || ' cannot deactivate an employee'
)
from (values (2, 'an employee with every permission'), (3, 'the employee themselves'), (6, 'a client'), (7, 'a Gerente'),
             (8, 'the admin'), (9, 'an operator')) x (n, label);
select throws_ok(
  $$ select tests.run(1, format('select public.deactivate_logistics_employee(%L)', tests.id(3)), 'aal1') $$,
  '42501', null, 'the principal needs the second factor to deactivate'
);
select throws_ok(
  $$ select tests.run_anon(format('select public.deactivate_logistics_employee(%L)', tests.id(3))) $$,
  '42501', null, 'anon cannot'
);
select is(
  (select active from public.logistics_staff where user_id = tests.id(3)), true, 'none of that deactivated them'
);
select throws_ok(
  $$ select tests.run(1, format('select public.deactivate_logistics_employee(%L)', tests.id(6))) $$,
  'P0002', 'employee not found', 'a client is not an employee'
);

select lives_ok(
  $$ select tests.run(1, format('select public.deactivate_logistics_employee(%L)', tests.id(3))) $$,
  'the principal deactivates an employee'
);
select results_eq(
  $$ select active, deactivated_by, deactivated_at is not null from public.logistics_staff where user_id = tests.id(3) $$,
  $$ values (false, tests.id(1), true) $$, 'they are marked inactive, by whom and when'
);
select is(
  (select count(*)::integer from public.logistics_permissions where user_id = tests.id(3)), 0, 'every permission is gone'
);
select is(tests.has(3, 'trips.chats'), false, 'the helper says no at once, even with a session that is still valid (aal2 token)');
select is(
  (select count(*)::integer from auth.sessions where user_id = tests.id(3)), 0, 'their sessions are closed'
);
select is(
  (select count(*)::integer from auth.refresh_tokens where user_id = tests.id(3)::text), 0, 'and their refresh tokens'
);
select is(
  (select count(*)::integer from auth.sessions where user_id = tests.id(2)), 1, 'the sessions of the others stay'
);
select results_eq(
  $$ select actor_id, old_data -> 'permissions', new_data ->> 'active' from public.audit_log
     where table_name = 'logistics_staff' and record_id = tests.id(3) and action = 'update' $$,
  $$ values (tests.id(1), '["loads.view", "trips.chats"]'::jsonb, 'false') $$,
  'it is in the audit log with the permissions they had'
);
select lives_ok(
  $$ select tests.run(1, format('select public.deactivate_logistics_employee(%L)', tests.id(3))) $$,
  'deactivating twice changes nothing'
);
select is(
  (select count(*)::integer from public.audit_log where table_name = 'logistics_staff' and record_id = tests.id(3) and action = 'update'),
  1, 'and does not repeat the audit entry'
);
select throws_ok(
  $$ select tests.run(1, format('select public.set_logistics_employee_permissions(%L, %L)', tests.id(3), '{loads.view}'::text[])) $$,
  '55000', 'employee is not active', 'a deactivated employee cannot be given permissions'
);
select throws_ok(
  $$ select tests.run(1, format('select public.set_logistics_employee_limits(%L, 1, null)', tests.id(3))) $$,
  '55000', 'employee is not active', 'nor limits'
);
select is(tests.sees(3, 'select 1 from public.logistics_permissions'), 0, 'a deactivated employee reads no permission');
select is(tests.has(3, 'home.view'), false, 'and holds none');
select set_eq(
  $$ select public.logistics_recipients('loads.view') $$,
  $$ select id from public.profiles where role = 'logistics' union values (tests.id(2)) $$,
  'a deactivated employee is no longer a recipient'
);

select throws_ok(
  format($q$ select tests.run(%s, format('select public.reactivate_logistics_employee(%%L)', tests.id(3))) $q$, n),
  '42501', null, label || ' cannot reactivate an employee'
)
from (values (2, 'an employee'), (3, 'the deactivated employee'), (6, 'a client'), (8, 'the admin')) x (n, label);
select lives_ok(
  $$ select tests.run(1, format('select public.reactivate_logistics_employee(%L)', tests.id(3))) $$,
  'the principal brings them back'
);
select results_eq(
  $$ select active, deactivated_at is null, (select count(*) from public.logistics_permissions where user_id = tests.id(3)) from public.logistics_staff where user_id = tests.id(3) $$,
  $$ values (true, true, 0::bigint) $$, 'active again and without permissions'
);
select is(tests.has(3, 'loads.view'), false, 'until the principal gives them again');

-- ---------------------------------------------------------------------------
-- An employee against what Logística does today (W2): the principal's RPCs and
-- tables stay the principal's. A is active with every key.
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::integer from public.loads where id = tests.val('bl')), 1, 'control: the brokered load exists'
);
select ok(
  tests.run(1, 'select count(*) from public.admin_brokered_loads()')::integer >= 1,
  'control: the principal sees the brokered loads'
);
select is(
  tests.run(1, 'select count(*) from public.load_negotiation_carriers(tests.val(''bl''))')::integer, 1,
  'control: and who offers on it'
);
select is(
  tests.run(1, 'select count(*) from public.load_offer_vehicles(tests.val(''bl''))')::integer, 1,
  'control: and with which unit'
);
select throws_ok(
  format($q$ select tests.run(2, %L) $q$, sql),
  '42501', null, 'an employee with every key cannot call ' || label
)
from (values
  ('select public.admin_brokered_loads()', 'admin_brokered_loads'),
  ('select public.admin_quote_brokered_load(tests.val(''bl''), 1300000, 1080000)', 'admin_quote_brokered_load'),
  ('select public.lock_offer_for_response(tests.val(''offer''), ''accept'')', 'lock_offer_for_response'),
  ('select public.admin_set_logistics(tests.id(4), true)', 'admin_set_logistics')
) x (sql, label);
select is(
  tests.run(2, 'select count(*) from public.load_negotiation_carriers(tests.val(''bl''))')::integer, 0,
  'an employee with every key learns nobody from load_negotiation_carriers'
);
select is(
  tests.run(2, 'select count(*) from public.load_offer_vehicles(tests.val(''bl''))')::integer, 0,
  'nor the unit from load_offer_vehicles'
);
select is(tests.run(2, 'select public.load_is_brokered(tests.val(''bl''))'), 'false', 'load_is_brokered answers false to an employee');
select is(
  tests.sees(2, 'select 1 from public.load_client_prices') + tests.sees(2, 'select 1 from public.loads')
  + tests.sees(2, 'select 1 from public.offers') + tests.sees(2, 'select 1 from public.negotiations')
  + tests.sees(2, 'select 1 from public.trips') + tests.sees(2, 'select 1 from public.trip_events')
  + tests.sees(2, 'select 1 from public.documents') + tests.sees(2, 'select 1 from public.companies')
  + tests.sees(2, 'select 1 from public.audit_log'),
  0, 'and reads no price, load, offer, negotiation, trip, event, document, company or audit log (each block opens its own)'
);
select ok(
  tests.sees(1, 'select 1 from public.load_client_prices') >= 1 and tests.sees(1, 'select 1 from public.offers') >= 1,
  'control: the principal still reads the prices and the offers, as before'
);
select throws_ok(
  $$ select tests.run(2, 'select public.cancel_load(tests.val(''bl''), ''x'')') $$,
  '42501', null, 'an employee cannot cancel a load (the principal cannot either today: cancel_load is not opened to Logística yet)'
);
select throws_ok(
  $$ select tests.run(3, 'select public.admin_brokered_loads()') $$,
  '42501', null, 'an employee brought back without permissions cannot either'
);

select * from finish();
rollback;
