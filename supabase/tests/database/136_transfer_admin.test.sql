-- N9 · Transferir la administración de una empresa cliente (N-D8):
--   * the main administrator gives it to an active employee, with the password
--     typed again and not reset by email; nobody else, and never to oneself;
--   * the principal of Logística or the admin recovers it, with a reason and
--     both checks; an employee of Logística with every permission cannot;
--   * the link of the platform: no permission, one alive, out of reach of the
--     company;
--   * what each one keeps, the notices of both, the history and the audit;
--   * never two main administrators, never none while somebody is active.
begin;
create extension if not exists pgtap with schema extensions;

select plan(113);

create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('aa360000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.company(p_n integer)
returns uuid
language sql
immutable
as $$ select ('ca360000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'n9-' || p_n || '@n9.test', now(),
          jsonb_build_object('role', p_role, 'phone', '+525500000000', 'full_name', 'Prueba ' || p_n), now(), now());
$$;

-- Runs p_sql as user p_n and returns its first value. p_password: how long ago
-- the session's password was typed (null: it was never typed in it).
create function tests.run(p_n integer, p_sql text, p_password interval default null, p_aal text default 'aal2')
returns text
language plpgsql
as $$
declare
  v text;
begin
  perform set_config('request.jwt.claims', (jsonb_build_object('sub', tests.id(p_n), 'role', 'authenticated', 'aal', p_aal)
    || case when p_password is null then jsonb_build_object('amr', jsonb_build_array(
              jsonb_build_object('method', 'otp', 'timestamp', extract(epoch from now())::bigint)))
       else jsonb_build_object('amr', jsonb_build_array(
              jsonb_build_object('method', 'password', 'timestamp', extract(epoch from now() - p_password)::bigint))) end)::text, true);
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

create function tests.transfer(p_n integer, p_to integer, p_password interval default interval '1 minute')
returns text
language sql
as $$ select tests.run(p_n, format('select ''done'' from public.transfer_client_administration(%L)', tests.id(p_to)), p_password) $$;

create function tests.recover(p_n integer, p_company integer, p_to integer, p_expected integer,
                              p_reason text default 'El administrador anterior dejó la empresa',
                              p_identity boolean default true, p_representation boolean default true,
                              p_aal text default 'aal2')
returns text
language sql
as $$
  select tests.run(p_n, format('select ''done'' from public.recover_client_administration(%L, %L, %L, %L, %L, %L)',
    tests.company(p_company), tests.id(p_to), tests.id(p_expected), p_reason, p_identity, p_representation), null, p_aal)
$$;

create function tests.principal(p_company integer) returns uuid language sql stable as $$
  select user_id from public.client_members where company_id = tests.company(p_company) and is_principal $$;

create function tests.perms(p_n integer) returns text[] language sql stable as $$
  select coalesce(array_agg(perm order by perm), '{}') from public.client_permissions where user_id = tests.id(p_n) $$;

create table tests.tokens (name text primary key, val text);
grant select, insert on tests.tokens to authenticated;

grant execute on all functions in schema tests to authenticated, anon, service_role;

-- ---------------------------------------------------------------------------
-- Fixtures. Client 1: 1 P main administrator · 2 T employee with team.manage ·
-- 3 E employee without permissions · 4 X deactivated · 5 U email not confirmed.
-- Client 6: 6 Q main administrator, alone. 7 M Gerente · 8 Z admin · 9 L
-- principal of Logística · 10 employee of Logística with every permission ·
-- 11 and 12 accounts without a company
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'shipper'), (3, 'shipper'), (4, 'shipper'), (5, 'shipper'), (6, 'shipper'),
  (7, 'manager'), (8, 'shipper'), (9, 'shipper'), (10, 'logistics_employee'), (11, 'shipper'), (12, 'shipper')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(9);
update public.profiles set role = 'admin' where id = tests.id(8);
update auth.users set email_confirmed_at = null where id = tests.id(5);
insert into public.logistics_staff (user_id) values (tests.id(10));
insert into public.logistics_permissions (user_id, perm) select tests.id(10), perm from public.logistics_permission_keys;

insert into public.companies (id, type, legal_name, rfc, status) values
  (tests.company(1), 'shipper', 'Envíos N9 SA de CV', 'EWD050505GH5', 'approved'),
  (tests.company(6), 'shipper', 'Otros Envíos N9 SA de CV', 'OEN050505GH9', 'approved'),
  (tests.company(7), 'carrier', 'Fletes N9 SA de CV', 'FWD040404CD4', 'approved');
update public.profiles set company_id = tests.company(1) where id = tests.id(1);
update public.profiles set company_id = tests.company(1) where id in (tests.id(2), tests.id(3), tests.id(4), tests.id(5));
update public.profiles set company_id = tests.company(6) where id = tests.id(6);
update public.profiles set company_id = tests.company(7) where id = tests.id(7);
insert into public.client_permissions (user_id, perm) values (tests.id(2), 'team.manage'), (tests.id(2), 'loads.view');
update public.client_members set active = false, deactivated_at = now() where user_id = tests.id(4);
select tests.run(1, $$ select token from public.create_client_employee_invitation('Pendiente P', '{loads.view}') $$);
select tests.run(2, $$ select token from public.create_client_employee_invitation('Pendiente T', '{loads.view}') $$);

-- ---------------------------------------------------------------------------
-- 1. The main administrator transfers it: who is refused
-- ---------------------------------------------------------------------------
select throws_ok(format('select tests.transfer(%s, %s)', n, target), '42501', null, label)
from (values
  (2, 2, 'an employee who administers the team cannot name themselves'),
  (2, 3, 'nor name somebody else'),
  (3, 3, 'nor an employee without permissions'),
  (4, 4, 'nor a deactivated one'),
  (4, 3, 'nor for somebody else'),
  (6, 3, 'the administrator of another client does not reach this team'),
  (7, 3, 'nor a Gerente'),
  (8, 3, 'the admin does not pass through here'),
  (9, 3, 'nor Logística'),
  (11, 3, 'nor an account without a company'),
  (1, 6, 'the administration does not leave the company'),
  (1, 11, 'nor go to an account without one')) x (n, target, label);
select throws_ok($$ select tests.transfer(1, 1) $$, '22023', null, 'not to oneself');
select throws_ok($$ select tests.transfer(1, 4) $$, '55000', 'employee is not active', 'not to a deactivated employee');
select throws_ok($$ select tests.transfer(1, 5) $$, '55000', 'email not confirmed', 'not to an email nobody confirmed');
select throws_ok($$ select tests.transfer(1, 3, null) $$, '42501', 'type the password again',
  'a session opened with a code of the mailbox does not transfer');
select throws_ok($$ select tests.transfer(1, 3, interval '11 minutes') $$, '42501', 'type the password again',
  'nor one whose password is older than 10 minutes');
update auth.users set recovery_sent_at = now(), last_sign_in_at = now() where id = tests.id(1);
select is((select password_changed_at from public.client_members where user_id = tests.id(1)), null,
  'asking for the reset email (anybody can) changes nothing');
update auth.users set encrypted_password = 'other' where id = tests.id(1);
select throws_ok($$ select tests.transfer(1, 3) $$, '42501', 'the password changed recently',
  'nor a new password, set from the mailbox or from an open session');
update public.client_members set password_changed_at = now() - interval '6 days' where user_id = tests.id(1);
select throws_ok($$ select tests.transfer(1, 3) $$, '42501', 'the password changed recently', 'for 7 days');
select throws_ok($$ select tests.run(1, 'update public.client_members set password_changed_at = null returning 1') $$, '42501', null,
  'and nobody clears the date by hand');
update public.client_members set password_changed_at = now() - interval '8 days' where user_id = tests.id(1);
select is(has_function_privilege('anon', f, 'execute'), false, f || ': not for anon')
from unnest(array['public.transfer_client_administration(uuid)', 'public.client_administration(uuid)',
  'public.create_client_recovery_invitation(uuid,text)',
  'public.recover_client_administration(uuid,uuid,uuid,text,boolean,boolean)']) f;
select is(has_function_privilege('authenticated', f, 'execute'), false, f || ': internal')
from unnest(array['public.move_client_administration(uuid,uuid,uuid,uuid,text,jsonb)',
  'public.lock_client_successor(uuid,uuid)', 'public.lock_client_administration(uuid)',
  'public.require_client_recovery_authority(uuid)']) f;
select is(tests.principal(1), tests.id(1), 'after every refusal, the administrator is the same');

-- ---------------------------------------------------------------------------
-- 2. And when it goes through
-- ---------------------------------------------------------------------------
select lives_ok($$ select tests.transfer(1, 3) $$, 'the main administrator transfers it to an employee');
select is(tests.principal(1), tests.id(3), 'who is now the main administrator');
select is((select count(*)::integer from public.client_members where company_id = tests.company(1) and is_principal), 1, 'the only one');
select results_eq(
  $$ select is_principal, active, tests.perms(1) from public.client_members where user_id = tests.id(1) $$,
  $$ values (false, true, '{company.manage,loads.send,loads.view,payments.view,quotes.respond,trips.manage,trips.view}'::text[]) $$,
  'the old one stays as an employee, without administering the team');
select throws_ok($$ select tests.transfer(1, 1) $$, '42501', null, 'and cannot take it back');
select throws_ok($$ select tests.run(1, 'select count(*) from public.client_team()') $$, '42501', null, 'nor open the team');
select is(tests.run(3, 'select count(*) from public.client_team()'), '5', 'the new one administers the team');
select lives_ok(
  $$ select tests.run(3, format('select ''done'' from public.set_client_employee_permissions(%L, ''{loads.view}'')', tests.id(1))) $$,
  'and limits the old one');
select results_eq(
  $$ select invitee_name, revoked_at is not null from public.invitations where company_id = tests.company(1) order by 1 $$,
  $$ values ('Pendiente P', true), ('Pendiente T', false) $$,
  'the links of the old administrator die; those of who still administers the team do not');
select results_eq(
  $$ select user_id, data ->> 'outcome', data ->> 'personName', data ->> 'byPlatform' from public.notifications
     where type = 'client_admin_transferred' order by 1 $$,
  $$ values (tests.id(1), 'handed_over', 'Prueba 3', 'false'), (tests.id(3), 'received', 'Prueba 1', 'false') $$,
  'both are told');
select is(tests.run(1, $$ select count(*) from public.notifications where type = 'client_admin_transferred' $$), '1',
  'the old one reads the notice without the permission of the team');
select results_eq(
  $$ select actor_id, record_id, old_data ->> 'principal', new_data ->> 'principal', new_data ->> 'previous_access'
     from public.audit_log where company_id = tests.company(1) and new_data ->> 'client_event' = 'admin_transferred' $$,
  $$ values (tests.id(1), tests.id(3), tests.id(1)::text, tests.id(3)::text, 'employee') $$,
  'audited: who, to whom and what the old one keeps');
select is(tests.run(3, $$ select actor_name || ':' || subject_name || ':' || coalesce(reason, '-') from public.client_team_history() where event = 'admin_transferred' $$),
  'Prueba 1:Prueba 3:-', 'and tells the transfer');

-- ---------------------------------------------------------------------------
-- 3. The platform recovers it: who is refused
-- ---------------------------------------------------------------------------
select throws_ok(format('select tests.recover(%s, 1, 2, 3)', n), '42501', null, label || ' does not recover it')
from (values (1, 'the old administrator'), (2, 'an employee who administers the team'), (3, 'the main administrator'),
  (4, 'a deactivated employee'), (6, 'another client'), (7, 'a Gerente'), (11, 'an account without a company'),
  (10, 'an employee of Logística with every permission')) x (n, label);
select throws_ok(format('select tests.recover(%s, 1, 2, 3, p_aal => ''aal1'')', n), '42501', null, label || ' without the second factor')
from (values (8, 'the admin'), (9, 'Logística')) x (n, label);
select throws_ok(format($q$ select tests.run(%s, format('select count(*) from public.client_administration(%%L)', tests.company(1))) $q$, n),
  '42501', null, label || ' does not read the people of a client here')
from (values (1, 'an employee'), (3, 'the main administrator'), (7, 'a Gerente'), (10, 'an employee of Logística')) x (n, label);
select throws_ok(format($q$ select tests.run(%s, format('select token from public.create_client_recovery_invitation(%%L, ''Ana'')', tests.company(1))) $q$, n),
  '42501', null, label || ' does not send the link of the platform')
from (values (2, 'an employee who administers the team'), (3, 'the main administrator'), (6, 'another client'), (10, 'an employee of Logística')) x (n, label);
select throws_ok(format('select tests.recover(9, 1, 2, 3, %L, %L, %L)', reason, identity, representation), '22023', null, label)
from (values
  (null, true, true, 'the reason is required'),
  ('   corto   ', true, true, 'with at least 10 characters'),
  ('El administrador se fue', false, true, 'the identity must be checked'),
  ('El administrador se fue', true, false, 'and the representation'),
  ('El administrador se fue', null, null, 'null is not a yes')) x (reason, identity, representation, label);
select throws_ok($$ select tests.recover(9, 1, 2, 1) $$, '55000', 'the main administrator changed',
  'a screen from before another transfer does nothing');
select throws_ok($$ select tests.recover(9, 1, 2, null) $$, '55000', 'the main administrator changed', 'nor one that saw no administrator');
select throws_ok($$ select tests.recover(9, 1, 3, 3) $$, '22023', 'choose another person', 'not to the same person');
select throws_ok($$ select tests.recover(9, 1, 4, 3) $$, '55000', 'employee is not active', 'not to a deactivated employee');
select throws_ok($$ select tests.recover(9, 1, 5, 3) $$, '55000', 'email not confirmed', 'not to an email nobody confirmed');
select throws_ok($$ select tests.recover(9, 1, 6, 3) $$, '42501', 'employee not found', 'not to a person of another client');
select throws_ok($$ select tests.recover(9, 1, 11, 3) $$, '42501', 'employee not found', 'nor to one of no company');
select throws_ok($$ select tests.recover(9, 7, 7, null) $$, 'P0002', null, 'a carrier has no such administration');
select is(tests.principal(1), tests.id(3), 'after every refusal, the administrator is the same');

-- ---------------------------------------------------------------------------
-- 4. And when it goes through
-- ---------------------------------------------------------------------------
insert into auth.sessions (id, user_id, created_at, updated_at) values (gen_random_uuid(), tests.id(3), now(), now());
insert into public.client_permissions (user_id, perm) values (tests.id(1), 'team.manage');
select tests.run(1, $$ select token from public.create_client_employee_invitation('Pendiente P2', '{loads.view}') $$);
delete from public.notifications;
select is(tests.run(9, format('select count(*) from public.client_administration(%L)', tests.company(1))), '5', 'Logística reads the people of the client');
select lives_ok($$ select tests.recover(9, 1, 2, 3) $$, 'the principal of Logística recovers it for an employee');
select is(tests.principal(1), tests.id(2), 'who is now the main administrator');
select is(tests.perms(2), '{}'::text[], 'without rows of permissions: they can do everything');
select results_eq(
  $$ select is_principal, active, deactivated_by, tests.perms(3) from public.client_members where user_id = tests.id(3) $$,
  $$ values (false, false, tests.id(9), '{}'::text[]) $$, 'the old one is deactivated');
select is((select count(*)::integer from auth.sessions where user_id = tests.id(3)), 0, 'without sessions');
select is(tests.run(3, 'select public.auth_company_id()'), null, 'and their live token opens nothing');
select throws_ok($$ select tests.transfer(3, 3) $$, '42501', null, 'nor takes it back');
select is((select count(*)::integer from public.invitations where company_id = tests.company(1) and revoked_at is null and accepted_at is null),
  0, 'no link of the team survives');
select results_eq(
  $$ select user_id, data ->> 'outcome', data ->> 'byPlatform' from public.notifications order by 1 $$,
  $$ values (tests.id(2), 'received', 'true'), (tests.id(3), 'removed', 'true') $$, 'both are told, also the deactivated one');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select set_eq($$ select user_id from public.claim_notifications(100, 60) $$, $$ values (tests.id(2)), (tests.id(3)) $$,
  'and both by email');
select results_eq(
  $$ select actor_id, record_id, old_data ->> 'principal', new_data ->> 'reason', new_data ->> 'identity_verified',
            new_data ->> 'representation_verified', new_data ->> 'previous_access'
     from public.audit_log where company_id = tests.company(1) and new_data ->> 'client_event' = 'admin_recovered' $$,
  $$ values (tests.id(9), tests.id(2), tests.id(3)::text, 'El administrador anterior dejó la empresa', 'true', 'true', 'deactivated') $$,
  'audited with the reason and the checks');
select is(tests.run(2, $$ select actor_name || ':' || subject_name || ':' || reason from public.client_team_history() where event = 'admin_recovered' $$),
  'Prueba 9:Prueba 2:El administrador anterior dejó la empresa', 'the history of the team says who and why');
select lives_ok($$ select tests.recover(8, 1, 1, 2) $$, 'the admin can do it too');

-- ---------------------------------------------------------------------------
-- 5. A company with nobody else: the link of the platform
-- ---------------------------------------------------------------------------
insert into tests.tokens select n, tests.run(9, format('select token from public.create_client_recovery_invitation(%L, %L)', tests.company(6), n))
from unnest(array['Primera', 'Segunda']) n;
select throws_ok($$ select tests.run(9, format('select token from public.create_client_recovery_invitation(%L, ''  '')', tests.company(6))) $$,
  '22023', null, 'the link needs a name');
select throws_ok($$ select * from public.invitation_preview((select val from tests.tokens where name = 'Primera')) $$, '22023', null,
  'a new link kills the one before');
select results_eq(
  $$ select company_legal_name, inviter_name, invitee_name from public.invitation_preview((select val from tests.tokens where name = 'Segunda')) $$,
  $$ values ('Otros Envíos N9 SA de CV', null::text, 'Segunda') $$, 'the preview names no sender');
select results_eq(
  $$ select client_permissions, created_by, expires_at from public.invitations where invitee_name = 'Segunda' $$,
  $$ values ('{}'::text[], null::uuid, now() + interval '72 hours') $$, 'it gives no permission and lasts 72 hours');
select throws_ok(
  $$ select tests.run(6, format('select ''done'' from public.revoke_client_employee_invitation(%L)', (select id from public.invitations where invitee_name = 'Segunda'))) $$,
  '42501', 'the platform sent this invitation', 'the current administrator cannot revoke it');
select throws_ok($$ insert into public.invitations (company_id, kind, business_unit_ids, invitee_name, client_permissions, token_hash, expires_at, from_platform)
  values (tests.company(6), 'client_employee', '{}', 'Ana', '{team.manage}', '\x01', now() + interval '1 hour', true) $$, '23514', null,
  'a link of the platform never carries a permission');
select is(tests.run(11, format('select public.accept_client_employee_invitation(%L)', (select val from tests.tokens where name = 'Segunda'))),
  tests.company(6)::text, 'the new person joins');
select results_eq($$ select is_principal, active, tests.perms(11) from public.client_members where user_id = tests.id(11) $$,
  $$ values (false, true, '{}'::text[]) $$, 'as an employee without permissions');
select throws_ok($$ select tests.transfer(11, 11) $$, '42501', null, 'who does not name themselves');
select throws_ok(format($q$ select tests.run(6, format('select ''done'' from public.%s', tests.id(11))) $q$, f), '42501',
  'the platform invited this person', 'the administrator does not get in the way: ' || split_part(f, '(', 1))
from unnest(array['deactivate_client_employee(%L)', 'set_client_employee_permissions(%L, ''''{loads.view}'''')']) f;
select lives_ok($$ select tests.recover(9, 6, 11, 6) $$, 'Logística gives them the administration');
select is(tests.principal(6), tests.id(11), 'and the company has its new administrator');
select is((select protected_until from public.client_members where user_id = tests.id(11)), null, 'the protection ends with the transfer');

-- ---------------------------------------------------------------------------
-- 6. Never without a main administrator
-- ---------------------------------------------------------------------------
select throws_ok($$ do $d$ begin
  delete from auth.users where id = tests.id(1);
  set constraints all immediate; end $d$ $$, '23514', null, 'deleting the account of the main administrator is refused while somebody is active');
set constraints all deferred;
select throws_ok($$ do $d$ begin
  update public.profiles set company_id = null where id = tests.id(1);
  set constraints all immediate; end $d$ $$, '23514', null, 'and so is taking them out of the company');
set constraints all deferred;
select throws_ok($$ do $d$ begin
  update public.client_members set is_principal = false where user_id = tests.id(1);
  set constraints all immediate; end $d$ $$, '23514', null, 'or taking the flag by hand');
set constraints all deferred;
select lives_ok($$ do $d$ begin
  delete from auth.users where id = tests.id(2);
  set constraints all immediate; end $d$ $$, 'an employee can be deleted');
set constraints all deferred;
select lives_ok($$ do $d$ begin
  delete from auth.users where id = tests.id(11);
  set constraints all immediate; end $d$ $$, 'and so can the last active account of a company');
set constraints all deferred;
select is(tests.principal(6), null, 'which is left without an administrator');
insert into tests.tokens values ('Tercera', tests.run(8, format('select token from public.create_client_recovery_invitation(%L, ''Tercera'')', tests.company(6))));
select tests.run(12, format('select public.accept_client_employee_invitation(%L)', (select val from tests.tokens where name = 'Tercera')));
select is(tests.principal(6), null, 'joining does not make anybody the administrator');
select lives_ok($$ select tests.recover(8, 6, 12, null) $$, 'the platform recovers a company without one');
select is(tests.principal(6), tests.id(12), 'and it has one again');
select lives_ok($$ do $d$ begin
  delete from public.client_members where company_id = tests.company(6);
  set constraints all immediate; end $d$ $$, 'a whole team may go at once');

select * from finish();
rollback;
