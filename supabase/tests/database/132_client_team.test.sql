-- N8 · Equipo del cliente (N-D8), base de datos:
--   * who is a member: the first account of a client company is its main
--     administrator, any other joins without permissions; the backfill;
--   * the tables: RLS, no client write, who reads what (own row, whoever
--     administers the team, the admin; nobody of another company);
--   * the invitation (D43): who creates and revokes it, single use, expiry,
--     wrong account, inviter who lost the authority, sign-up without a phone;
--   * each permission against every RPC and table of a client: it opens what it
--     says and nothing else (one employee per permission);
--   * deactivating ends the access at once, also with a live token, on every
--     table, file and RPC; the main administrator cannot be touched;
--   * the limits of an employee with `team.manage`;
--   * notices, history.
-- The same roles against another company: supabase/seed-tests/security_matrix.
begin;
create extension if not exists pgtap with schema extensions;

select plan(831);

create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('aa320000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'n8-' || p_n || '@n8.test', now(),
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
    'cargoType', 'palletized', 'description', 'Tarimas N8', 'weightKg', 8000, 'unitType', 'dry_van',
    'specialRequirements', jsonb_build_array(), 'proposedPriceCents', 1150000
  );
$$;

grant execute on all functions in schema tests to authenticated, anon, service_role;
grant usage on schema tests to service_role;


create table tests.tokens (name text primary key, val text);
grant select, insert on tests.tokens to authenticated;

-- Invites as p_n and keeps the token.
create function tests.invite(p_n integer, p_name text, p_perms text[], p_hours integer default 168)
returns void
language sql
as $$
  insert into tests.tokens values (p_name, tests.run(p_n,
    format('select token from public.create_client_employee_invitation(%L, %L, %s)', p_name, p_perms, p_hours)));
$$;

create function tests.token(p_name text) returns text language sql stable as $$ select val from tests.tokens where name = p_name $$;

create function tests.invitation(p_name text) returns uuid language sql stable as $$
  select id from public.invitations where token_hash = public.invitation_token_hash(tests.token(p_name)) $$;

create function tests.accept(p_n integer, p_name text)
returns text
language sql
as $$ select tests.run(p_n, format('select public.accept_client_employee_invitation(%L)', tests.token(p_name))); $$;

create function tests.perms(p_n integer) returns text[] language sql stable as $$
  select coalesce(array_agg(perm order by perm), '{}') from public.client_permissions where user_id = tests.id(p_n) $$;

-- p_call, with %L for the target, as user p_n.
create function tests.on_member(p_n integer, p_call text, p_target integer)
returns text
language sql
as $$ select tests.run(p_n, format('select ''done'' from public.' || p_call, tests.id(p_target))); $$;

grant execute on all functions in schema tests to authenticated, anon, service_role;

-- ---------------------------------------------------------------------------
-- Fixtures: 1 P main administrator of the client · 2 T employee with
-- team.manage · 3 X employee to deactivate · 4 N account without a company ·
-- 5 U the same, email not confirmed · 6 Q main administrator of another client ·
-- 7 M Gerente of the carrier · 8 Z admin · 9 L principal of Logística ·
-- 11..18 one employee per permission · 20 and 21 to join by invitation
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'shipper'), (3, 'shipper'), (4, 'shipper'), (5, 'shipper'), (6, 'shipper'),
  (7, 'manager'), (8, 'shipper'), (9, 'shipper'), (11, 'shipper'), (12, 'shipper'), (13, 'shipper'),
  (14, 'shipper'), (15, 'shipper'), (16, 'shipper'), (17, 'shipper'), (18, 'shipper'),
  (20, 'shipper'), (21, 'shipper')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(9);
update public.profiles set role = 'admin' where id = tests.id(8);
update auth.users set email_confirmed_at = null where id = tests.id(5);

insert into public.companies (id, type, legal_name, rfc, status) values
  ('ca320000-0000-4000-8000-000000000001', 'shipper', 'Envíos N8 SA de CV', 'EWD050505GH5', 'approved'),
  ('ca320000-0000-4000-8000-000000000006', 'shipper', 'Otros Envíos N8 SA de CV', 'OEN050505GH9', 'approved'),
  ('ca320000-0000-4000-8000-000000000007', 'carrier', 'Fletes N8 SA de CV', 'FWD040404CD4', 'approved');
update public.profiles p set company_id = ('ca320000-0000-4000-8000-' || right(p.id::text, 12))::uuid
where p.id in (tests.id(1), tests.id(6), tests.id(7));

-- ---------------------------------------------------------------------------
-- Who is a member
-- ---------------------------------------------------------------------------
select results_eq(
  $$ select is_principal, active, company_id from public.client_members where user_id = tests.id(1) $$,
  $$ values (true, true, 'ca320000-0000-4000-8000-000000000001'::uuid) $$,
  'the first account of a client company is its main administrator'
);
select is((select count(*)::integer from public.client_members where user_id in (tests.id(7), tests.id(8), tests.id(9), tests.id(4))),
  0, 'nobody else is a member: a carrier, the admin, Logística, an account without a company');
update public.profiles set company_id = 'ca320000-0000-4000-8000-000000000001' where id = tests.id(3);
select results_eq(
  $$ select is_principal, active, tests.perms(3) from public.client_members where user_id = tests.id(3) $$,
  $$ values (false, true, '{}'::text[]) $$,
  'a second account that reaches the company by another way joins without permissions'
);
select throws_ok(
  $$ update public.client_members set is_principal = true where user_id = tests.id(3) $$,
  '23505', null, 'a company has only one main administrator'
);
select throws_ok(
  $$ update public.client_members set active = false, deactivated_at = now() where user_id = tests.id(1) $$,
  '23514', null, 'the main administrator cannot be inactive, whoever writes it'
);
select is(
  (select count(*)::integer from public.companies c where c.type = 'shipper'
     and exists (select 1 from public.profiles p where p.company_id = c.id and p.role = 'shipper')
     and (select count(*) from public.client_members m where m.company_id = c.id and m.is_principal) <> 1),
  0, 'every client company with accounts has one main administrator'
);

-- The closed list and the grants.
select set_eq(
  $$ select perm from public.client_permission_keys $$,
  array['loads.view', 'loads.send', 'quotes.respond', 'trips.view', 'trips.manage', 'payments.view',
        'company.manage', 'team.manage'],
  'the permissions of the proposal'
);
select ok(
  (select bool_and(c.relrowsecurity) from pg_class c where c.oid in ('public.client_permission_keys'::regclass,
    'public.client_members'::regclass, 'public.client_permissions'::regclass)),
  'the three tables have RLS'
);
select ok(
  not has_table_privilege('authenticated', t, 'insert, update, delete, truncate')
  and not has_any_column_privilege('authenticated', t, 'insert, update')
  and not has_table_privilege('anon', t, 'select'),
  t || ': clients never write it and anon never reads it'
)
from unnest(array['public.client_members', 'public.client_permissions', 'public.client_permission_keys']) t;

-- ---------------------------------------------------------------------------
-- The invitation
-- ---------------------------------------------------------------------------
select throws_ok(
  format($q$ select tests.run(%s, 'select token from public.create_client_employee_invitation(''Ana'', ''{loads.view}'')') $q$, n),
  '42501', null, label || ' cannot invite'
)
from (values (3, 'an employee without the permission'), (4, 'an account without a company'), (7, 'a Gerente'),
             (8, 'the admin'), (9, 'Logística')) x (n, label);
select throws_ok(
  $$ select tests.run_anon('select token from public.create_client_employee_invitation(''Ana'', ''{loads.view}'')') $$,
  '42501', null, 'anon cannot invite'
);
select throws_ok(
  format('select tests.run(1, %L)', 'select token from public.create_client_employee_invitation(' || args || ')'),
  '22023', null, label
)
from (values
  ($a$'', '{loads.view}'$a$, 'the link needs a name'),
  ($a$'Ana', null$a$, 'the permissions are required'),
  ($a$'Ana', '{loads.everything}'$a$, 'an unknown permission is refused'),
  ($a$'Ana', '{loads.view}', 0$a$, 'the expiry is at least an hour'),
  ($a$'Ana', '{loads.view}', 721$a$, 'and at most 720 hours')) x (args, label);
select throws_ok(
  $$ select tests.run(1, 'select invitation_id from public.create_invitation(''client_employee'', ''{}'')') $$,
  '42501', null, 'the RPC of carriers does not mint this kind'
);
select throws_ok(
  $$ select tests.run(7, 'select invitation_id from public.create_invitation(''client_employee'', ''{}'')') $$,
  '22023', null, 'not for a Gerente either'
);

select tests.invite(1, 'Teresa Equipo', '{team.manage,trips.manage,loads.view}');
select tests.invite(1, 'Vencida', '{loads.view}');
select tests.invite(1, 'Revocada', '{loads.view}');
select is(char_length(tests.token('Teresa Equipo')), 43, 'the token has 256 bits');
select ok(
  not exists (select 1 from public.invitations i join tests.tokens v on v.val = encode(i.token_hash, 'hex')),
  'only its hash is stored'
);
select results_eq(
  $$ select company_id, client_permissions, created_by from public.invitations where id = tests.invitation('Teresa Equipo') $$,
  $$ values ('ca320000-0000-4000-8000-000000000001'::uuid, '{loads.view,team.manage,trips.manage,trips.view}'::text[], tests.id(1)) $$,
  'the link keeps the company and the permissions, with the ones they need'
);
update public.invitations set expires_at = now() - interval '1 minute' where id = tests.invitation('Vencida');
select throws_ok(
  format($q$ select tests.run(%s, format('select public.revoke_client_employee_invitation(%%L)', tests.invitation('Revocada'))) $q$, n),
  '42501', null, label || ' cannot revoke the link'
)
from (values (3, 'an employee without the permission'), (6, 'another client'), (7, 'a Gerente'), (8, 'the admin'), (9, 'Logística')) x (n, label);
select lives_ok(
  $$ select tests.run(1, format('select public.revoke_client_employee_invitation(%L)', tests.invitation('Revocada'))) $$,
  'the main administrator revokes a link'
);
select throws_ok(
  $$ select tests.run(1, format('select public.revoke_client_employee_invitation(%L)', tests.invitation('Revocada'))) $$,
  '22023', null, 'once'
);
select is(tests.sees(n, 'select id from public.invitations'), seen, label)
from (values (1, 3, 'the main administrator lists the links of the team'), (3, 0, 'an employee without the permission sees none'),
             (6, 0, 'nor another client'), (7, 0, 'nor a carrier (its units contain the empty list)'),
             (9, 0, 'nor Logística'), (4, 0, 'nor an account without a company')) x (n, seen, label);

select results_eq(
  $$ select kind::text, company_legal_name, business_unit_names, inviter_name, invitee_name, invitee_phone
     from public.invitation_preview(tests.token('Teresa Equipo')) $$,
  $$ values ('client_employee', 'Envíos N8 SA de CV', '{}'::text[], 'Prueba 1', 'Teresa Equipo', null::text) $$,
  'the preview names the company and who invites, and no permission'
);
select throws_ok(
  format($q$ select * from public.invitation_preview(tests.token(%L)) $q$, x), '22023', 'invalid or expired invitation',
  x || ': no preview'
) from unnest(array['Vencida', 'Revocada']) x;

select throws_ok(format($q$ select tests.accept(%s, 'Teresa Equipo') $q$, n), '42501', msg, label)
from (values (1, 'user already belongs to a company', 'the main administrator cannot take their own link'),
             (6, 'user already belongs to a company', 'nor the administrator of another client'),
             (7, 'only client accounts can accept this invitation', 'nor a carrier'),
             (8, 'only client accounts can accept this invitation', 'nor the admin'),
             (9, 'only client accounts can accept this invitation', 'nor Logística'),
             (5, 'email not confirmed', 'nor an account whose email is not confirmed')) x (n, msg, label);
select throws_ok(
  $$ select tests.run_anon(format('select public.accept_client_employee_invitation(%L)', tests.token('Teresa Equipo'))) $$,
  '42501', null, 'anon cannot take it'
);
select throws_ok(format($q$ select tests.accept(4, %L) $q$, x), '22023', 'invalid or expired invitation', x || ' does not serve')
from unnest(array['Vencida', 'Revocada']) x;
select throws_ok(
  $$ select tests.run(4, 'select public.accept_client_employee_invitation(''short'')') $$,
  '22023', 'invalid or expired invitation', 'nor a malformed token'
);

select is(tests.accept(2, 'Teresa Equipo'), 'ca320000-0000-4000-8000-000000000001', 'the employee joins the company that invited');
select results_eq(
  $$ select is_principal, active, invited_by, tests.perms(2) from public.client_members where user_id = tests.id(2) $$,
  $$ values (false, true, tests.id(1), '{loads.view,team.manage,trips.manage,trips.view}'::text[]) $$,
  'with the permissions of the link, not as main administrator'
);
select is((select company_id from public.profiles where id = tests.id(2)), 'ca320000-0000-4000-8000-000000000001'::uuid,
  'and the company in the profile');
select throws_ok($$ select tests.accept(4, 'Teresa Equipo') $$, '22023', 'invalid or expired invitation', 'the link serves once');

-- An email and a password are enough to sign up, only with a live link.
create function tests.sign_up_without_phone(p_n integer, p_role text, p_hash text)
returns void language sql as $$
  insert into auth.users (id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'n8-' || p_n || '@n8.test',
          jsonb_strip_nulls(jsonb_build_object('role', p_role, 'client_invitation', p_hash)), now(), now());
$$;
select tests.invite(1, 'Sin teléfono', '{loads.view}');
select throws_ok(format($q$ select tests.sign_up_without_phone(30, %L, %L) $q$, r, h), '22023', null, label)
from (values
  ('shipper', null, 'a client signs up with a phone'),
  ('shipper', repeat('ab', 32), 'also with an unknown link'),
  ('shipper', encode(public.invitation_token_hash(tests.token('Vencida')), 'hex'), 'an expired one'),
  ('shipper', encode(public.invitation_token_hash(tests.token('Teresa Equipo')), 'hex'), 'or a used one'),
  ('manager', encode(public.invitation_token_hash(tests.token('Sin teléfono')), 'hex'), 'and a Gerente always')) x (r, h, label);
select lives_ok(
  $$ select tests.sign_up_without_phone(30, 'shipper', encode(public.invitation_token_hash(tests.token('Sin teléfono')), 'hex')) $$,
  'with a live link the phone is not asked'
);
select is((select company_id from public.profiles where id = tests.id(30)), null, 'signing up joins no company: accepting does');

-- ---------------------------------------------------------------------------
-- What an employee with team.manage may and may not do
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ select tests.invite(2, 'Más', '{payments.view}') $$, '42501', null, 'they cannot give a permission they do not hold');
select throws_ok(
  $$ select tests.invite(2, 'Más', '{team.manage}') $$, '42501', null, 'nor team.manage, though they hold it');
select lives_ok($$ select tests.invite(2, 'De Teresa', '{loads.view,trips.manage}') $$, 'they invite with what they hold');
select lives_ok($$ select tests.invite(2, 'De Teresa 2', '{loads.view}') $$, 'and again');
select throws_ok(
  format('select tests.on_member(2, %L, 1)', call), '42501', null,
  'they cannot touch the main administrator: ' || call
) from unnest(array['set_client_employee_permissions(%L, ''{}'')', 'deactivate_client_employee(%L)',
                    'reactivate_client_employee(%L)']) call;
select throws_ok(
  format('select tests.on_member(%s, %L, %s)', n, call, n), '42501', 'cannot change your own access',
  'nobody changes their own access (' || n || '): ' || call
) from (values (1), (2)) u (n), unnest(array['set_client_employee_permissions(%L, ''{}'')', 'deactivate_client_employee(%L)']) call;
select throws_ok(
  format('select tests.on_member(2, %L, 3)', format('set_client_employee_permissions(%%L, %L)', x)),
  '42501', null, 'nor give to somebody else ' || x
) from unnest(array['{payments.view}', '{team.manage}', '{loads.view,quotes.respond}']) x;
select lives_ok(
  $$ select tests.run(2, format('select public.set_client_employee_permissions(%L, ''{loads.view}'')', tests.id(3))) $$,
  'they give what they hold');
select is(tests.perms(3), '{loads.view}', 'and it is given');
select tests.run(1, format('select public.set_client_employee_permissions(%L, ''{payments.view,quotes.respond}'')', tests.id(3)));
select is(tests.perms(3), '{loads.view,payments.view,quotes.respond}', 'the main administrator gives anything');
select lives_ok(
  $$ select tests.run(2, format('select public.set_client_employee_permissions(%L, ''{payments.view,trips.view}'')', tests.id(3))) $$,
  'what the employee already had stays, though the delegate does not hold it');
select is(tests.perms(3), '{payments.view,trips.view}', 'and the rest changes');
-- Another one with team.manage: only the main administrator touches them.
update public.profiles set company_id = 'ca320000-0000-4000-8000-000000000001' where id = tests.id(18);
select tests.run(1, format('select public.set_client_employee_permissions(%L, ''{team.manage}'')', tests.id(18)));
select throws_ok(
  format('select tests.on_member(2, %L, 18)', call), '42501', null,
  'an employee with team.manage does not touch another: ' || call
) from unnest(array['set_client_employee_permissions(%L, ''{}'')', 'deactivate_client_employee(%L)']) call;
select throws_ok(
  format('select tests.on_member(%s, %L, 3)', n, call), '42501', null, label || ': ' || call
) from (values (6, 'another client'), (7, 'a Gerente'), (8, 'the admin'), (9, 'Logística'), (4, 'an account without a company')) u (n, label),
  unnest(array['set_client_employee_permissions(%L, ''{}'')', 'deactivate_client_employee(%L)', 'reactivate_client_employee(%L)']) call;

-- Who sent the link lost the authority: what they had sent dies or shrinks.
select tests.run(1, format('select public.set_client_employee_permissions(%L, ''{team.manage,loads.view}'')', tests.id(2)));
select tests.accept(20, 'De Teresa');
select is(tests.perms(20), '{loads.view}', 'a link never gives more than what its sender holds on accepting');
select tests.run(1, format('select public.set_client_employee_permissions(%L, ''{loads.view}'')', tests.id(2)));
select throws_ok($$ select tests.accept(21, 'De Teresa 2') $$, '22023', 'invalid or expired invitation',
  'the link of who no longer administers the team does not serve');
select throws_ok($$ select * from public.invitation_preview(tests.token('De Teresa 2')) $$, '22023', null, 'nor has a preview');
select throws_ok(
  $$ select tests.run(2, 'select count(*) from public.client_team()') $$, '42501', null, 'and they no longer read the team');

-- ---------------------------------------------------------------------------
-- The work of the company: a load quoted and waiting for the answer, another
-- already a trip with a file, an incident, a chat, a payment and an invoice
-- ---------------------------------------------------------------------------
insert into public.vehicles (id, company_id, kind, plate, unit_type, capacity_kg) values
  ('ea320000-0000-4000-8000-000000000001', 'ca320000-0000-4000-8000-000000000007', 'rigid', 'HL32301', 'dry_van', 30000);
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
select v.company_id, r.id, 'vehicle', v.id, v.company_id || '/vehicle/' || v.id || '/' || gen_random_uuid() || '.pdf',
       'approved', case when r.requires_expiry then now() + interval '1 year' end
from public.vehicles v cross join public.document_requirements r
where v.id = 'ea320000-0000-4000-8000-000000000001'
  and r.owner_type = 'vehicle' and r.is_required and r.archived_at is null;

-- One employee per permission, before anything happens, so the notices show.
create table tests.holders (n integer primary key, perm text);
insert into tests.holders values (11, 'loads.view'), (12, 'loads.send'), (13, 'quotes.respond'), (14, 'trips.view'),
  (15, 'trips.manage'), (16, 'payments.view'), (17, 'company.manage'), (18, 'team.manage');
grant select on tests.holders to authenticated;
update public.profiles set company_id = 'ca320000-0000-4000-8000-000000000001'
where id in (select tests.id(n) from tests.holders);
select tests.run(1, format('select public.set_client_employee_permissions(%L, %L)', tests.id(n), array[perm]))
from tests.holders;

select tests.keep('draft', 1, 'select public.create_load(tests.payload())');
select tests.keep('quoted', 1, 'select public.request_brokered_load(tests.payload(), null)');
select tests.run(9, 'select public.admin_quote_brokered_load(tests.val(''quoted''), 1200000, 1080000)');
select tests.keep('bl', 1, 'select public.request_brokered_load(tests.payload(), null)');
select tests.run(9, 'select public.admin_quote_brokered_load(tests.val(''bl''), 1200000, 1080000)');
select tests.run(1, 'select public.approve_brokered_quote(tests.val(''bl''), 1200000)');
select tests.keep('offer', 7,
  'select public.make_offer(tests.val(''bl''), 1080000, null, ''ea320000-0000-4000-8000-000000000001'')');
select tests.keep('trip', 9, 'select public.accept_offer(tests.val(''offer''))');
insert into public.operators (id, company_id, full_name)
values ('da320000-0000-4000-8000-000000000001', 'ca320000-0000-4000-8000-000000000007', 'Óscar Operador');
update public.trips set vehicle_id = 'ea320000-0000-4000-8000-000000000001', operator_id = 'da320000-0000-4000-8000-000000000001',
  assigned_at = now(), status = 'in_transit' where id = tests.val('trip');
insert into tests.vals select 'chat', id from public.conversations where trip_id = tests.val('trip') and kind = 'trip';
insert into public.trip_documents (trip_id, kind, storage_path, file_name, uploaded_by)
values (tests.val('trip'), 'carta_porte', tests.val('trip') || '/aa320000-0000-4000-8000-0000000000f2.pdf', 'cp.pdf', tests.id(7));
insert into public.trip_evidence (trip_id, stage, storage_path, sha256, captured_at, uploaded_by)
values (tests.val('trip'), 'pickup', tests.val('trip') || '/pickup/aa320000-0000-4000-8000-0000000000f1.jpg',
        repeat('ab', 32), now(), tests.id(7));
insert into public.trip_locations (trip_id, recorded_at, latitude, longitude)
values (tests.val('trip'), now() - interval '2 minutes', 25.60, -100.40);
insert into public.documents (id, company_id, requirement_id, owner_type, owner_id, storage_path, status)
select 'fa320000-0000-4000-8000-000000000001', c.id, r.id, 'company', c.id,
       c.id || '/company/' || c.id || '/aa320000-0000-4000-8000-0000000000f3.pdf', 'approved'
from public.companies c cross join lateral (
  select id from public.document_requirements where owner_type = 'company' and archived_at is null
    and coalesce(company_type, 'shipper') = 'shipper' and not requires_expiry order by taxpayer_type nulls first, code limit 1) r
where c.id = 'ca320000-0000-4000-8000-000000000001';
insert into storage.objects (bucket_id, name, owner_id, metadata) values
  ('evidence', tests.val('trip') || '/pickup/aa320000-0000-4000-8000-0000000000f1.jpg', tests.id(7), '{"size": 1}'),
  ('trip-documents', tests.val('trip') || '/aa320000-0000-4000-8000-0000000000f2.pdf', tests.id(7), '{"size": 1}'),
  ('trip-documents', tests.val('trip') || '/aa320000-0000-4000-8000-0000000000f6.pdf', tests.id(15), '{"size": 1}'),
  ('documents', 'ca320000-0000-4000-8000-000000000001/company/ca320000-0000-4000-8000-000000000001/aa320000-0000-4000-8000-0000000000f5.pdf',
   tests.id(17), '{"size": 1}'),
  ('documents', 'ca320000-0000-4000-8000-000000000001/company/ca320000-0000-4000-8000-000000000001/aa320000-0000-4000-8000-0000000000f3.pdf',
   tests.id(1), '{"size": 1}');
-- A direct load, as those published before N-D4 closed publish_load, with an offer waiting.
select tests.keep('dl', 1, 'select public.create_load(tests.payload())');
update public.loads set status = 'published', published_at = now() where id = tests.val('dl');
select tests.keep('doffer', 7,
  'select public.make_offer(tests.val(''dl''), 1140000, null, ''ea320000-0000-4000-8000-000000000001'')');
insert into public.freight_invoices (trip_id, direction, cfdi_uuid, issuer_rfc, receiver_rfc, total_cents, currency,
                                     issued_at, validation, xml_path, pdf_path)
values (tests.val('trip'), 'fulmis_to_client', gen_random_uuid(), 'FUL010101AB1', 'EWD050505GH5', 1200000, 'MXN', now(),
        (enum_range(null::public.freight_invoice_validation))[1], tests.val('trip') || '/fulmis_to_client/aa320000-0000-4000-8000-0000000000f4.xml', tests.val('trip') || '/fulmis_to_client/aa320000-0000-4000-8000-0000000000f4.pdf');
insert into storage.objects (bucket_id, name, metadata) values ('invoices', tests.val('trip') || '/fulmis_to_client/aa320000-0000-4000-8000-0000000000f4.xml', '{"size": 1}');
select tests.keep('link_load', 1, 'select id from public.create_share_link(''load_public'', tests.val(''dl''))');
select tests.keep('link_trip', 1, 'select id from public.create_share_link(''trip_tracking_public'', null, tests.val(''trip''))');

-- ---------------------------------------------------------------------------
-- Each permission opens what it says and nothing else
-- ---------------------------------------------------------------------------
-- 'yes' when p_sql returns something for user p_n; 'no' when it returns
-- nothing or is refused (42501); any other error is itself the answer. What it
-- wrote is rolled back.
create function tests.outcome(p_n integer, p_sql text)
returns text
language plpgsql
as $$
declare
  v text;
begin
  begin
    v := tests.run(p_n, p_sql);
    raise exception 'n8_rollback';
  exception
    when insufficient_privilege then
      return 'no';
    when others then
      if sqlerrm = 'n8_rollback' then
        return case when coalesce(v, '0') in ('', '0', 'false') then 'no' else 'yes' end;
      end if;
      return sqlstate || ' ' || sqlerrm;
  end;
end;
$$;

create table tests.doors (door text primary key, opens text[] not null, sql text not null);
insert into tests.doors values
  -- Reading
  ('read loads', '{loads.view,loads.send,quotes.respond}', 'select count(*) from public.loads'),
  ('read prices', '{loads.view,loads.send,quotes.respond}', 'select count(*) from public.load_client_prices'),
  ('read negotiations', '{loads.view,loads.send,quotes.respond}', 'select count(*) from public.negotiations'),
  ('read offers', '{loads.view,loads.send,quotes.respond}', 'select count(*) from public.offers'),
  ('client_loads: a load that is not a trip', '{loads.view,loads.send,quotes.respond}',
   'select count(*) from public.client_loads() where id = tests.val(''quoted'')'),
  ('client_loads: a load that is a trip', '{loads.view,loads.send,quotes.respond,trips.view,trips.manage}',
   'select count(*) from public.client_loads() where id = tests.val(''bl'')'),
  ('client_loads: its price', '{loads.view,loads.send,quotes.respond}',
   'select count(*) from public.client_loads() where id = tests.val(''bl'') and coalesce(agreed_price_cents, proposed_price_cents) is not null'),
  ('load_offer_vehicles', '{loads.view,loads.send,quotes.respond}',
   'select count(*) from public.load_offer_vehicles(tests.val(''dl''))'),
  ('load_negotiation_carriers', '{loads.view,loads.send,quotes.respond}',
   'select count(*) from public.load_negotiation_carriers(tests.val(''dl''))'),
  ('read trips', '{trips.view,trips.manage}', 'select count(*) from public.trips'),
  ('read trip events', '{trips.view,trips.manage}', 'select count(*) from public.trip_events'),
  ('read evidence', '{trips.view,trips.manage}', 'select count(*) from public.trip_evidence'),
  ('read positions', '{trips.view,trips.manage}', 'select count(*) from public.trip_locations'),
  ('read trip documents', '{trips.view,trips.manage}', 'select count(*) from public.trip_documents'),
  ('open trip files', '{trips.view,trips.manage}',
   'select count(*) from storage.objects where bucket_id in (''evidence'', ''trip-documents'')'),
  ('read the trip chat', '{trips.view,trips.manage}', 'select count(*) from public.conversations where kind = ''trip'''),
  ('read the chat of a negotiation', '{loads.view,loads.send,quotes.respond}',
   'select count(*) from public.conversations where kind = ''negotiation'''),
  ('read the link of a load', '{loads.view,loads.send,quotes.respond}', 'select count(*) from public.share_links where load_id is not null'),
  ('read the link of a trip', '{trips.view,trips.manage}', 'select count(*) from public.share_links where trip_id is not null'),
  ('Cartera', '{payments.view}', 'select count(*) from public.shipper_freight_ledger()'),
  ('read invoices', '{payments.view}', 'select count(*) from public.freight_invoices'),
  ('open invoices', '{payments.view}', 'select count(*) from storage.objects where bucket_id = ''invoices'''),
  ('shipper_trip_parties', '{trips.view,trips.manage}', 'select count(*) from public.shipper_trip_parties(array[tests.val(''trip'')])'),
  ('read company documents', '{company.manage}', 'select count(*) from public.documents'),
  ('open company documents', '{company.manage}', 'select count(*) from storage.objects where bucket_id = ''documents'''),
  ('read the team', '{team.manage}', 'select count(*) from public.client_members where user_id <> auth.uid()'),
  ('read the permissions of others', '{team.manage}', 'select count(*) from public.client_permissions where user_id <> auth.uid()'),
  ('read the links of the team', '{team.manage}', 'select count(*) from public.invitations'),
  ('client_team', '{team.manage}', 'select count(*) from public.client_team()'),
  ('client_team_history', '{team.manage}', 'select count(*) from public.client_team_history()'),
  ('read the company', '{loads.view,loads.send,quotes.respond,trips.view,trips.manage,payments.view,company.manage,team.manage}',
   'select count(*) from public.companies'),
  -- Acting
  ('create_load', '{loads.send}', 'select public.create_load(tests.payload())'),
  ('update_load', '{loads.send}', 'select ''done'' from public.update_load(tests.val(''draft''), tests.payload())'),
  ('request_brokered_load', '{loads.send}', 'select public.request_brokered_load(tests.payload(), null)'),
  ('request_brokered_draft', '{loads.send}', 'select ''done'' from public.request_brokered_draft(tests.val(''draft''), null)'),
  ('cancel_load', '{loads.send}', 'select ''done'' from public.cancel_load(tests.val(''quoted''), ''Ya no'')'),
  ('share a load', '{loads.send}', 'select id from public.create_share_link(''load_public'', tests.val(''dl''))'),
  ('stop sharing a load', '{loads.send}', 'select ''done'' from public.revoke_share_link(tests.val(''link_load''))'),
  ('approve_brokered_quote', '{quotes.respond}', 'select ''done'' from public.approve_brokered_quote(tests.val(''quoted''), 1200000)'),
  ('reject_brokered_quote', '{quotes.respond}', 'select ''done'' from public.reject_brokered_quote(tests.val(''quoted''), 1200000, ''Caro'')'),
  ('accept_offer', '{quotes.respond}', 'select public.accept_offer(tests.val(''doffer''))'),
  ('reject_offer', '{quotes.respond}', 'select ''done'' from public.reject_offer(tests.val(''doffer''))'),
  ('report_incident', '{trips.manage}', 'select public.report_incident(tests.val(''trip''), ''delay'', ''Va tarde'')'),
  ('share a trip', '{trips.manage}', 'select id from public.create_share_link(''trip_tracking_public'', null, tests.val(''trip''))'),
  ('stop sharing a trip', '{trips.manage}', 'select ''done'' from public.revoke_share_link(tests.val(''link_trip''))'),
  ('send_message', '{trips.manage}', 'select public.send_message(tests.val(''chat''), ''Hola'')'),
  ('mark_conversation_read', '{trips.view,trips.manage}', 'select ''done'' from public.mark_conversation_read(tests.val(''chat''))'),
  ('update the company', '{company.manage}',
   'with u as (update public.companies set contact_name = ''Otra'' returning 1) select count(*) from u'),
  ('upload a company document', '{company.manage}',
   'with u as (insert into storage.objects (bucket_id, name, owner_id) values (''documents'',
      ''ca320000-0000-4000-8000-000000000001/company/ca320000-0000-4000-8000-000000000001/'' || gen_random_uuid() || ''.pdf'',
      auth.uid()::text) returning 1) select count(*) from u'),
  ('submit_document', '{company.manage}',
   'select public.submit_document((select requirement_id from public.documents limit 1), ''company'',
      ''ca320000-0000-4000-8000-000000000001'',
      ''ca320000-0000-4000-8000-000000000001/company/ca320000-0000-4000-8000-000000000001/aa320000-0000-4000-8000-0000000000f5.pdf'')'),
  ('set_provider_status', '{quotes.respond,trips.manage}',
   'select public.set_provider_status(''ca320000-0000-4000-8000-000000000007'', ''approved'')'),
  ('add_trip_document', '{trips.manage}',
   'select public.add_trip_document(tests.val(''trip''), ''other'', tests.val(''trip'') || ''/aa320000-0000-4000-8000-0000000000f6.pdf'', ''x.pdf'')'),
  ('upload a trip document', '{trips.manage}',
   'with u as (insert into storage.objects (bucket_id, name, owner_id) values (''trip-documents'',
      tests.val(''trip'') || ''/'' || gen_random_uuid() || ''.pdf'', auth.uid()::text) returning 1) select count(*) from u'),
  ('invite', '{team.manage}', 'select invitation_id from public.create_client_employee_invitation(''Ana'', ''{}'')'),
  ('set permissions', '{team.manage}', 'select ''done'' from public.set_client_employee_permissions(tests.id(3), ''{}'')'),
  ('deactivate', '{team.manage}', 'select ''done'' from public.deactivate_client_employee(tests.id(3))');
grant select on tests.doors to authenticated;

select is(
  tests.outcome(h.n, d.sql), case when h.perm = any (d.opens) then 'yes' else 'no' end,
  h.perm || case when h.perm = any (d.opens) then ' opens: ' else ' does not open: ' end || d.door
)
from tests.doors d cross join tests.holders h order by h.n, d.door;
select is(tests.outcome(1, d.sql), 'yes', 'the main administrator opens: ' || d.door)
-- (these two take the file each one uploaded)
from tests.doors d where d.door not in ('add_trip_document', 'submit_document') order by d.door;
select is(tests.outcome(20, d.sql), case when 'loads.view' = any (d.opens) then 'yes' else 'no' end, 'the invited employee: ' || d.door)
from tests.doors d where d.door in ('read loads', 'create_load', 'read trips', 'Cartera') order by d.door;
select is(tests.outcome(6, d.sql), 'no', 'another client does not open: ' || d.door)
from tests.doors d
where d.sql ~ 'tests\.val|tests\.id' or d.door ~ '^(read|open) (loads|prices|trips|invoices|company documents|the team)' order by d.door;

-- Together: payments.view shows the price of a trip.
select tests.run(1, format('select public.set_client_employee_permissions(%L, ''{trips.view,payments.view}'')', tests.id(3)));
select is(tests.outcome(3, d.sql), 'yes', 'trips.view with payments.view: ' || d.door)
from tests.doors d where d.door in ('client_loads: its price', 'client_loads: a load that is a trip');

-- confirm_delivery and trip documents, on the state they need.
update public.trips set status = 'assigned' where id = tests.val('trip');
select is(tests.outcome(n, $$ select 'done' from public.cancel_trip(tests.val('trip'), 'shipper_request', 'Ya no') $$),
          case when n in (1, 15) then 'yes' else 'no' end, 'cancel_trip, user ' || n)
from unnest(array[1, 11, 12, 13, 14, 15, 16, 17, 18]) n;
update public.trips set status = 'delivered', delivered_at = now() where id = tests.val('trip');
select is(tests.outcome(n, $$ select 'done' from public.confirm_delivery(tests.val('trip'), 'Completo') $$),
          case when n in (1, 15) then 'yes' else 'no' end, 'confirm_delivery, user ' || n)
from unnest(array[1, 11, 12, 13, 14, 15, 16, 17, 18]) n;

-- The Edge Function that opens a shared document names the user.
select is(public.client_user_holds(tests.id(14), 'trips.view'), true, 'client_user_holds: who holds it');
select is(public.client_user_holds(tests.id(11), 'trips.view'), false, 'client_user_holds: who does not');

-- ---------------------------------------------------------------------------
-- Notices
-- ---------------------------------------------------------------------------
select is(
  exists (select 1 from public.notifications where user_id = tests.id(n) and type = 'brokered_load_quoted'), got,
  'the quote is told to who sees the loads: ' || n
) from (values (1, true), (11, true), (12, true), (13, true), (14, false), (16, false), (18, false)) x (n, got);
-- Rows from before N6 cut the types a client is told of: they stay in the inbox.
alter table public.notifications disable trigger notifications_client_minimum;
insert into public.notifications (user_id, type, data)
select tests.id(n), t::public.notification_type, '{}'
from unnest(array[1, 11, 14, 16, 17]) n, unnest(array['trip_status_changed', 'freight_overdue', 'document_approved', 'company_approved']) t;
select is(
  (select array_agg(type::text order by type::text) from public.notifications
   where user_id = tests.id(n) and data = '{}'), got, 'the notices of user ' || n
) from (values
  (1, '{company_approved,document_approved,freight_overdue,trip_status_changed}'::text[]),
  (11, '{company_approved}'), (14, '{company_approved,trip_status_changed}'),
  (16, '{company_approved,freight_overdue}'), (17, '{company_approved,document_approved}')) x (n, got);
-- A chat message goes by its conversation: a negotiation shows prices.
insert into public.notifications (user_id, type, data)
select tests.id(n), 'chat_message', jsonb_build_object('kind', k, 'preview', 'Te lo dejo en $42,000')
from unnest(array[1, 11, 14, 16]) n, unnest(array['trip', 'negotiation']) k;
alter table public.notifications enable trigger notifications_client_minimum;
select is(
  (select array_agg(data ->> 'kind' order by data ->> 'kind') from public.notifications
   where user_id = tests.id(n) and type = 'chat_message' and data ? 'preview' and not data ? 'conversationId'),
  got, 'the chat notices of user ' || n
) from (values (1, '{negotiation,trip}'::text[]), (11, '{negotiation}'), (14, '{trip}'), (16, null)) x (n, got);
select is(
  (select array_agg(t::text) from unnest(enum_range(null::public.notification_type)) t
   where public.client_notice_perm(t, '{}') is not null and public.client_notice_perm(t, '{}') <> ''
     and not exists (select 1 from public.client_permission_keys k where k.perm = public.client_notice_perm(t, '{}'))),
  null, 'every notice maps to a permission that exists'
);
select cmp_ok(tests.sees(14, $$ select 1 from public.notifications where type = 'trip_status_changed' $$), '>=', 1, 'they read it');
select tests.run(1, format('select public.set_client_employee_permissions(%L, ''{loads.view}'')', tests.id(14)));
select is(tests.sees(14, $$ select 1 from public.notifications where type = 'trip_status_changed' $$), 0,
  'and stop reading it with the permission');
select is(tests.sees(14, $$ select 1 from public.notifications where type = 'chat_message' $$), 0,
  'nor the chat of the trip');
select tests.run_service('select count(*) from public.claim_notifications(500, 60)');
select is(
  (select string_agg(distinct dispatch_error, ',') from public.notifications where user_id = tests.id(14) and type = 'trip_status_changed'),
  'recipient_inactive', 'what was waiting to be sent is closed, not sent');

-- ---------------------------------------------------------------------------
-- Deactivating
-- ---------------------------------------------------------------------------
select tests.run(1, format('select public.set_client_employee_permissions(%L,
  ''{loads.view,loads.send,quotes.respond,trips.view,trips.manage,payments.view,company.manage,team.manage}'')', tests.id(3)));
select is(tests.outcome(3, d.sql), 'yes', 'with every permission: ' || d.door)
from tests.doors d where d.door not in ('set permissions', 'deactivate', 'read positions', 'add_trip_document', 'submit_document') order by d.door;
select tests.invite(3, 'De X', '{loads.view}');
insert into auth.sessions (id, user_id, created_at, updated_at) values (gen_random_uuid(), tests.id(3), now(), now());
insert into public.notifications (user_id, type, data) values (tests.id(3), 'document_expiring', '{"x": 1}');
select lives_ok($$ select tests.run(1, format('select public.deactivate_client_employee(%L)', tests.id(3))) $$,
  'the main administrator deactivates an employee');
select results_eq(
  $$ select active, deactivated_by, tests.perms(3) from public.client_members where user_id = tests.id(3) $$,
  $$ values (false, tests.id(1), '{}'::text[]) $$, 'they lose every permission');
select is((select count(*)::integer from auth.sessions where user_id = tests.id(3)), 0, 'and their sessions');
-- The token they still hold (tests.run sends its claims) opens nothing. The rows of the permissions are
-- put back by hand to prove that being inactive is enough.
insert into public.client_permissions (user_id, perm) select tests.id(3), perm from public.client_permission_keys;
select is(tests.outcome(3, d.sql), 'no', 'deactivated: ' || d.door) from tests.doors d order by d.door;
delete from public.client_permissions where user_id = tests.id(3);
select is(tests.run(3, 'select public.auth_company_id()'), null, 'auth_company_id() is empty');
select is(tests.run(3, 'select public.is_company_approved()'), 'false', 'is_company_approved() is false');
select is(tests.sees(3, 'select 1 from public.notifications'), 0, 'they read no notice');
select is(tests.sees(3, 'select 1 from public.profiles where id <> auth.uid()'), 0, 'nor their colleagues');
select is(tests.sees(3, 'select 1 from public.client_members'), 1, 'only that they are deactivated');
-- Every table with RLS, also the ones later blocks add: only rows of their own person.
create function tests.leaks(p_n integer)
returns setof text
language plpgsql
as $$
declare
  r record;
begin
  for r in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
      and exists (select 1 from pg_attribute a where a.attrelid = c.oid and not a.attisdropped
                  and a.attname in ('company_id', 'shipper_company_id', 'trip_id', 'load_id', 'conversation_id')
                  and has_column_privilege('authenticated', c.oid, a.attnum, 'select'))
      and c.relname not in ('client_members', 'profiles')
  loop
    if tests.sees(p_n, format('select 1 from public.%I', r.relname)) > 0 then
      return next r.relname;
    end if;
  end loop;
end;
$$;
select is_empty('select * from tests.leaks(3)', 'a deactivated employee reads no row of any table of a company');
select isnt_empty('select * from tests.leaks(1)', '(the main administrator does)');
select throws_ok($$ select tests.accept(21, 'De X') $$, '22023', 'invalid or expired invitation', 'the links they sent die');
select throws_ok(
  $$ select tests.run(1, format('select public.set_client_employee_permissions(%L, ''{loads.view}'')', tests.id(3))) $$,
  '55000', null, 'a deactivated employee gets no permission');
select ok((select count(*) from public.loads where shipper_company_id = 'ca320000-0000-4000-8000-000000000001') >= 4,
  'the information of the company stays');
select tests.run(1, format('select public.deactivate_client_employee(%L)', tests.id(3)));
select is(
  (select count(*)::integer from public.audit_log where record_id = tests.id(3) and new_data ->> 'client_event' = 'deactivated'),
  1, 'deactivating twice is one change');
select tests.invite(1, 'Otra vez', '{loads.view}');
select throws_ok($$ select tests.accept(3, 'Otra vez') $$, '42501', 'user already belongs to a company', 'nor do they come back with a link');
select lives_ok($$ select tests.run(1, format('select public.reactivate_client_employee(%L)', tests.id(3))) $$, 'they are reactivated');
select is(tests.outcome(3, 'select count(*) from public.loads'), 'no', 'without the permissions they had');
select is(tests.run(3, 'select public.auth_company_id()'), 'ca320000-0000-4000-8000-000000000001', 'and with their company');

-- ---------------------------------------------------------------------------
-- History
-- ---------------------------------------------------------------------------
select tests.run(13, 'select public.approve_brokered_quote(tests.val(''quoted''), 1200000)');
select tests.keep('sent', 12, 'select public.request_brokered_load(tests.payload(), null)');
select tests.run(12, 'select public.cancel_load(tests.val(''sent''), ''Ya no'')');
create function tests.history(p_n integer, p_event text)
returns text
language sql
as $$ select tests.run(p_n, format('select count(*) from public.client_team_history(100) where event = %L', p_event)) $$;
select cmp_ok(tests.history(1, e)::integer, '>=', 1, 'the history has: ' || e)
from unnest(array['invited', 'invitation_revoked', 'joined', 'permissions_changed', 'deactivated', 'reactivated',
                  'load_sent', 'quote_approved', 'load_cancelled']) e;
select results_eq(
  $$ select actor_id, record_id from public.audit_log
     where new_data ->> 'client_event' = 'quote_approved' and record_id = tests.val('quoted') $$,
  $$ values (tests.id(13), tests.val('quoted')) $$, 'who accepted the quote, and of which load');
select is(
  tests.run(1, $$ select actor_name || ' > ' || subject_name from public.client_team_history(100) where event = 'deactivated' $$),
  'Prueba 1 > Prueba 3', 'who did it and to whom');
select is(tests.history(18, 'load_sent'), '0', 'without loads.view the history has no loads');
select isnt(tests.history(18, 'joined'), '0', 'but has the team');
select is(tests.run(6, 'select count(*) from public.client_team_history(100)'), '0', 'another client reads only their own');
select throws_ok(format('select tests.run(%s, ''select count(*) from public.client_team_history()'')', n), '42501', null,
  'the history is not for user ' || n) from unnest(array[7, 9, 11, 4]) n;
select is(
  tests.run(1, 'select count(*) from public.client_team_history(100) where event is null'), '0',
  'what Logística or the admin did with the company does not show');
select is(tests.sees(1, 'select 1 from public.audit_log'), 0, 'and the audit log itself stays the admin''s');
select is(
  tests.run(1, $$ with a as (select * from public.client_team_history(2)),
                       b as (select * from public.client_team_history(100, (select min(occurred_at) from a),
                             (select id from a order by occurred_at, id limit 1)))
                  select count(*) from a join b using (id) $$),
  '0', 'the next page does not repeat rows');

select * from finish();
rollback;
