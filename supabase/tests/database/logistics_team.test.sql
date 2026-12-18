begin;

select plan(56);

-- ---------------------------------------------------------------------------
-- Helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create function public.tap_try_dml(p_sql text)
returns bigint
language plpgsql
as $$
declare
  n bigint;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
exception
  when insufficient_privilege then
    return -1;
end;
$$;

-- ---------------------------------------------------------------------------
-- Fixtures
-- P  = primary Logistics profile
-- E  = employee with partial permissions
-- E2 = employee already deactivated
-- C  = client (non-Logistics)
-- N, N2, N3 = invitees redeeming invitations
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, aud, role)
values
  ('a0000000-0000-0000-0000-000000000001', 'principal@example.com', 'authenticated', 'authenticated'),
  ('a0000000-0000-0000-0000-000000000002', 'empleado@example.com', 'authenticated', 'authenticated'),
  ('a0000000-0000-0000-0000-000000000003', 'inactivo@example.com', 'authenticated', 'authenticated'),
  ('a0000000-0000-0000-0000-000000000004', 'cliente@example.com', 'authenticated', 'authenticated'),
  ('a0000000-0000-0000-0000-000000000005', 'nuevo@example.com', 'authenticated', 'authenticated'),
  ('a0000000-0000-0000-0000-000000000006', 'vencida@example.com', 'authenticated', 'authenticated'),
  ('a0000000-0000-0000-0000-000000000007', 'revocada@example.com', 'authenticated', 'authenticated')
on conflict (id) do nothing;

insert into public.profiles (id, role, full_name)
values
  ('a0000000-0000-0000-0000-000000000001', 'logistics', 'Principal Logistica'),
  ('a0000000-0000-0000-0000-000000000002', 'logistics', 'Empleado Logistica'),
  ('a0000000-0000-0000-0000-000000000003', 'logistics', 'Empleado Inactivo'),
  ('a0000000-0000-0000-0000-000000000004', 'client', 'Cliente Prueba'),
  ('a0000000-0000-0000-0000-000000000005', 'logistics', 'Nuevo Empleado'),
  ('a0000000-0000-0000-0000-000000000006', 'logistics', 'Invitacion Vencida'),
  ('a0000000-0000-0000-0000-000000000007', 'logistics', 'Invitacion Revocada')
on conflict (id) do update set role = excluded.role, full_name = excluded.full_name;

insert into public.logistics_staff (profile_id, is_primary, active, permissions)
values
  ('a0000000-0000-0000-0000-000000000001', true, true, '{"loads":true,"trips":true,"directory":true,"finance":true,"team":true}'::jsonb),
  ('a0000000-0000-0000-0000-000000000002', false, true, '{"loads":true,"trips":true}'::jsonb),
  ('a0000000-0000-0000-0000-000000000003', false, false, '{"loads":true}'::jsonb);

-- ---------------------------------------------------------------------------
-- Schema
-- ---------------------------------------------------------------------------
select has_table('public', 'logistics_staff', 'logistics_staff exists');
select has_table('public', 'logistics_invitations', 'logistics_invitations exists');
select has_table('public', 'logistics_action_log', 'logistics_action_log exists');

select ok(
  (select relrowsecurity from pg_class where oid = 'public.logistics_staff'::regclass),
  'RLS enabled on logistics_staff'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.logistics_invitations'::regclass),
  'RLS enabled on logistics_invitations'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.logistics_action_log'::regclass),
  'RLS enabled on logistics_action_log'
);

-- ---------------------------------------------------------------------------
-- Primary profile
-- ---------------------------------------------------------------------------
set local "request.jwt.claims" to '{"sub":"a0000000-0000-0000-0000-000000000001","role":"authenticated"}';
set local "request.jwt.claim.sub" to 'a0000000-0000-0000-0000-000000000001';
set local role authenticated;

select is(
  (select count(*) from public.logistics_staff),
  3::bigint,
  'primary sees all staff rows'
);

select is(
  public.has_logistics_permission('finance'),
  true,
  'primary has finance permission'
);

select lives_ok(
  $$select set_config('test.tok1', public.invite_logistics_employee('nuevo@example.com', '{"loads":true}'::jsonb)::text, false)$$,
  'primary can invite an employee'
);

select lives_ok(
  $$select set_config('test.tok2', public.invite_logistics_employee('vencida@example.com', '{"loads":true}'::jsonb)::text, false)$$,
  'primary can create a second invitation (to expire)'
);

select lives_ok(
  $$select set_config('test.tok3', public.invite_logistics_employee('revocada@example.com', '{"loads":true}'::jsonb)::text, false)$$,
  'primary can create a third invitation (to revoke)'
);

select is(
  (select count(*) from public.logistics_invitations where email = 'nuevo@example.com'),
  1::bigint,
  'primary can read the invitation it created'
);

select ok(
  (select expires_at is not null and expires_at > now()
     from public.logistics_invitations where email = 'nuevo@example.com'),
  'invitation has a future expiry'
);

select is(
  (select count(*) from public.logistics_invitations
    where token_hash = current_setting('test.tok1')),
  0::bigint,
  'raw token is not stored in clear'
);

select ok(
  exists (
    select 1 from public.logistics_action_log
    where actor_id = 'a0000000-0000-0000-0000-000000000001'
      and action like '%invite%'
  ),
  'invitation is logged with the primary as actor'
);

select lives_ok(
  $$select public.set_logistics_permissions('a0000000-0000-0000-0000-000000000002', '{"loads":true,"finance":true}'::jsonb)$$,
  'primary can edit employee permissions'
);

select ok(
  exists (
    select 1 from public.logistics_action_log
    where actor_id = 'a0000000-0000-0000-0000-000000000001'
      and action like '%permission%'
  ),
  'permission change is logged with the primary as actor'
);

select ok(
  public.tap_try_dml($$update public.logistics_staff set active = false where profile_id = 'a0000000-0000-0000-0000-000000000002'$$) <= 0,
  'primary cannot change staff rows by direct update (RPC only)'
);

select ok(
  public.tap_try_dml($$update public.logistics_action_log set action = 'tampered'$$) <= 0,
  'action log cannot be updated directly'
);

select ok(
  public.tap_try_dml($$delete from public.logistics_action_log$$) <= 0,
  'action log cannot be deleted directly'
);

-- ---------------------------------------------------------------------------
-- Employee with partial permissions
-- ---------------------------------------------------------------------------
reset role;
set local "request.jwt.claims" to '{"sub":"a0000000-0000-0000-0000-000000000002","role":"authenticated"}';
set local "request.jwt.claim.sub" to 'a0000000-0000-0000-0000-000000000002';
set local role authenticated;

select is(
  (select count(*) from public.logistics_staff
    where profile_id <> 'a0000000-0000-0000-0000-000000000002'),
  0::bigint,
  'employee only reads their own staff row'
);

select is(
  public.has_logistics_permission('finance'),
  true,
  'employee has the finance permission granted by the primary'
);

select is(
  public.has_logistics_permission('team'),
  false,
  'employee does not have the team permission'
);

select is(
  (select count(*) from public.logistics_invitations),
  0::bigint,
  'employee cannot read invitations'
);

select is(
  (select count(*) from public.logistics_action_log),
  0::bigint,
  'employee cannot read the action log'
);

select throws_ok(
  $$select public.invite_logistics_employee('otro@example.com', '{}'::jsonb)$$,
  null::char(5),
  null::text,
  'employee cannot invite'
);

select throws_ok(
  $$select public.set_logistics_permissions('a0000000-0000-0000-0000-000000000002', '{"team":true}'::jsonb)$$,
  null::char(5),
  null::text,
  'employee cannot edit permissions'
);

select throws_ok(
  $$select public.deactivate_logistics_employee('a0000000-0000-0000-0000-000000000001')$$,
  null::char(5),
  null::text,
  'employee cannot deactivate anyone'
);

select ok(
  public.tap_try_dml($$update public.logistics_staff set permissions = '{"team":true}'::jsonb where profile_id = 'a0000000-0000-0000-0000-000000000002'$$) <= 0,
  'employee cannot escalate their own permissions by direct update'
);

select ok(
  public.tap_try_dml($$insert into public.logistics_staff (profile_id, is_primary, active, permissions) values ('a0000000-0000-0000-0000-000000000005', true, true, '{}'::jsonb)$$) <= 0,
  'employee cannot insert staff rows'
);

select ok(
  public.tap_try_dml($$insert into public.logistics_action_log (actor_id, action, entity_type) values ('a0000000-0000-0000-0000-000000000001', 'forged', 'staff')$$) <= 0,
  'employee cannot forge action log entries'
);

select ok(
  public.tap_try_dml($$update public.logistics_invitations set revoked_at = now()$$) <= 0,
  'employee cannot modify invitations'
);

-- ---------------------------------------------------------------------------
-- Redemption (single use, expiry, revocation)
-- ---------------------------------------------------------------------------
reset role;

update public.logistics_invitations
   set expires_at = now() - interval '1 day'
 where email = 'vencida@example.com';

update public.logistics_invitations
   set revoked_at = now()
 where email = 'revocada@example.com';

select lives_ok(
  $$select public.redeem_logistics_invitation(current_setting('test.tok1'), 'a0000000-0000-0000-0000-000000000005')$$,
  'a valid invitation can be redeemed'
);

select ok(
  exists (
    select 1 from public.logistics_staff
    where profile_id = 'a0000000-0000-0000-0000-000000000005'
      and active
      and not is_primary
  ),
  'redeeming creates an active, non-primary staff row'
);

select is(
  (select permissions->>'loads' from public.logistics_staff
    where profile_id = 'a0000000-0000-0000-0000-000000000005'),
  'true',
  'redeemed staff row carries the invited permissions'
);

select ok(
  (select used_at is not null from public.logistics_invitations where email = 'nuevo@example.com'),
  'redeemed invitation is marked as used'
);

select ok(
  exists (
    select 1 from public.logistics_action_log
    where actor_id = 'a0000000-0000-0000-0000-000000000005'
      and action like '%redeem%'
  ),
  'redemption is logged with the new employee as actor'
);

select throws_ok(
  $$select public.redeem_logistics_invitation(current_setting('test.tok1'), 'a0000000-0000-0000-0000-000000000005')$$,
  null::char(5),
  null::text,
  'a used invitation cannot be redeemed again'
);

select throws_ok(
  $$select public.redeem_logistics_invitation(current_setting('test.tok2'), 'a0000000-0000-0000-0000-000000000006')$$,
  null::char(5),
  null::text,
  'an expired invitation cannot be redeemed'
);

select throws_ok(
  $$select public.redeem_logistics_invitation(current_setting('test.tok3'), 'a0000000-0000-0000-0000-000000000007')$$,
  null::char(5),
  null::text,
  'a revoked invitation cannot be redeemed'
);

select throws_ok(
  $$select public.redeem_logistics_invitation('not-a-real-token', 'a0000000-0000-0000-0000-000000000006')$$,
  null::char(5),
  null::text,
  'an unknown token cannot be redeemed'
);

select ok(
  not exists (
    select 1 from public.logistics_staff
    where profile_id = 'a0000000-0000-0000-0000-000000000006'
  ),
  'expired invitation did not create a staff row'
);

select ok(
  not exists (
    select 1 from public.logistics_staff
    where profile_id = 'a0000000-0000-0000-0000-000000000007'
  ),
  'revoked invitation did not create a staff row'
);

-- ---------------------------------------------------------------------------
-- Newly redeemed employee
-- ---------------------------------------------------------------------------
set local "request.jwt.claims" to '{"sub":"a0000000-0000-0000-0000-000000000005","role":"authenticated"}';
set local "request.jwt.claim.sub" to 'a0000000-0000-0000-0000-000000000005';
set local role authenticated;

select throws_ok(
  $$select public.invite_logistics_employee('otro@example.com', '{}'::jsonb)$$,
  null::char(5),
  null::text,
  'redeemed employee cannot invite'
);

select is(
  (select count(*) from public.logistics_staff),
  1::bigint,
  'redeemed employee only sees their own staff row'
);

-- ---------------------------------------------------------------------------
-- Deactivation
-- ---------------------------------------------------------------------------
reset role;
set local "request.jwt.claims" to '{"sub":"a0000000-0000-0000-0000-000000000001","role":"authenticated"}';
set local "request.jwt.claim.sub" to 'a0000000-0000-0000-0000-000000000001';
set local role authenticated;

select lives_ok(
  $$select public.deactivate_logistics_employee('a0000000-0000-0000-0000-000000000002')$$,
  'primary can deactivate an employee'
);

select ok(
  exists (
    select 1 from public.logistics_action_log
    where actor_id = 'a0000000-0000-0000-0000-000000000001'
      and action like '%deactivate%'
  ),
  'deactivation is logged with the primary as actor'
);

reset role;

select is(
  (select active from public.logistics_staff
    where profile_id = 'a0000000-0000-0000-0000-000000000002'),
  false,
  'deactivated employee is marked inactive'
);

set local "request.jwt.claims" to '{"sub":"a0000000-0000-0000-0000-000000000002","role":"authenticated"}';
set local "request.jwt.claim.sub" to 'a0000000-0000-0000-0000-000000000002';
set local role authenticated;

select is(
  public.has_logistics_permission('loads'),
  false,
  'deactivated employee loses the loads permission'
);

select is(
  public.has_logistics_permission('finance'),
  false,
  'deactivated employee loses the finance permission'
);

reset role;
set local "request.jwt.claims" to '{"sub":"a0000000-0000-0000-0000-000000000003","role":"authenticated"}';
set local "request.jwt.claim.sub" to 'a0000000-0000-0000-0000-000000000003';
set local role authenticated;

select is(
  public.has_logistics_permission('loads'),
  false,
  'employee deactivated beforehand has no permissions'
);

-- ---------------------------------------------------------------------------
-- Client (non-Logistics)
-- ---------------------------------------------------------------------------
reset role;
set local "request.jwt.claims" to '{"sub":"a0000000-0000-0000-0000-000000000004","role":"authenticated"}';
set local "request.jwt.claim.sub" to 'a0000000-0000-0000-0000-000000000004';
set local role authenticated;

select is(
  (select count(*) from public.logistics_staff),
  0::bigint,
  'client cannot read logistics_staff'
);

select is(
  (select count(*) from public.logistics_invitations),
  0::bigint,
  'client cannot read logistics_invitations'
);

select is(
  (select count(*) from public.logistics_action_log),
  0::bigint,
  'client cannot read logistics_action_log'
);

select is(
  public.has_logistics_permission('loads'),
  false,
  'client has no Logistics permissions'
);

select throws_ok(
  $$select public.invite_logistics_employee('otro@example.com', '{}'::jsonb)$$,
  null::char(5),
  null::text,
  'client cannot invite Logistics employees'
);

reset role;

select * from finish();

rollback;