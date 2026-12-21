-- pgTAP: equipo del cliente (client_members, client_invitations, client_activity).
-- Cubre RLS, aislamiento entre empresas, permisos, invitaciones vencidas,
-- revocadas o reutilizadas, el último administrador y el empleado desactivado.

begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions, auth;

select plan(32);

-- Helper: true si la sentencia lanza una excepción (se ejecuta con el rol actual).
create function pg_temp.fails(p_sql text) returns boolean
language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when others then
  return true;
end;
$$;
grant execute on function pg_temp.fails(text) to public;

-- ---------------------------------------------------------------------------
-- Fixtures (como superusuario)
-- ---------------------------------------------------------------------------
-- Usuarios
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'authenticated', 'authenticated', 'admin.a@example.com'),
  ('00000000-0000-0000-0000-0000000000a2', 'authenticated', 'authenticated', 'publicador.a@example.com'),
  ('00000000-0000-0000-0000-0000000000a3', 'authenticated', 'authenticated', 'lectura.a@example.com'),
  ('00000000-0000-0000-0000-0000000000a4', 'authenticated', 'authenticated', 'nuevo.a@example.com'),
  ('00000000-0000-0000-0000-0000000000a5', 'authenticated', 'authenticated', 'otro.a@example.com'),
  ('00000000-0000-0000-0000-0000000000b1', 'authenticated', 'authenticated', 'admin.b@example.com');

-- Empresas
insert into client_companies (id, legal_name) values
  ('00000000-0000-0000-0000-00000000000a', 'Empresa A SA de CV'),
  ('00000000-0000-0000-0000-00000000000b', 'Empresa B SA de CV');

-- Miembros
insert into client_members (id, company_id, user_id, role, status, permissions) values
  ('00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-00000000000a',
   '00000000-0000-0000-0000-0000000000a1', 'admin', 'active',
   array['publish_loads','accept_quotes','review_trips','view_payments','manage_team']),
  ('00000000-0000-0000-0000-0000000001a2', '00000000-0000-0000-0000-00000000000a',
   '00000000-0000-0000-0000-0000000000a2', 'employee', 'active',
   array['publish_loads']),
  ('00000000-0000-0000-0000-0000000001a3', '00000000-0000-0000-0000-00000000000a',
   '00000000-0000-0000-0000-0000000000a3', 'employee', 'active',
   array[]::text[]),
  ('00000000-0000-0000-0000-0000000001b1', '00000000-0000-0000-0000-00000000000b',
   '00000000-0000-0000-0000-0000000000b1', 'admin', 'active',
   array['publish_loads','accept_quotes','review_trips','view_payments','manage_team']);

-- Invitaciones de prueba (token en claro solo existe aquí; en BD se guarda el hash)
insert into client_invitations (id, company_id, email, token_hash, permissions, expires_at, revoked_at, redeemed_at, invited_by) values
  ('00000000-0000-0000-0000-0000000002a1', '00000000-0000-0000-0000-00000000000a',
   'nuevo.a@example.com', encode(sha256(convert_to('valid-token', 'utf8')), 'hex'),
   array['publish_loads'], now() + interval '3 days', null, null,
   '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000002a2', '00000000-0000-0000-0000-00000000000a',
   'vencido.a@example.com', encode(sha256(convert_to('expired-token', 'utf8')), 'hex'),
   array['publish_loads'], now() - interval '1 day', null, null,
   '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000002a3', '00000000-0000-0000-0000-00000000000a',
   'revocado.a@example.com', encode(sha256(convert_to('revoked-token', 'utf8')), 'hex'),
   array['publish_loads'], now() + interval '3 days', now(), null,
   '00000000-0000-0000-0000-0000000000a1');

-- Actividad previa de ambas empresas
insert into client_activity (company_id, actor_user_id, event_type, metadata) values
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000a1', 'employee_invited', '{}'::jsonb),
  ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000b1', 'employee_invited', '{}'::jsonb);

-- ---------------------------------------------------------------------------
-- 1-3. RLS habilitado en las tablas nuevas
-- ---------------------------------------------------------------------------
select ok(
  (select relrowsecurity from pg_class where oid = 'public.client_members'::regclass),
  'RLS enabled on client_members'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.client_invitations'::regclass),
  'RLS enabled on client_invitations'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.client_activity'::regclass),
  'RLS enabled on client_activity'
);

-- ---------------------------------------------------------------------------
-- Aislamiento entre empresas: administrador A
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

-- 4
select is(
  (select count(*)::int from client_members
    where company_id = '00000000-0000-0000-0000-00000000000a'),
  3,
  'admin A sees the three members of company A'
);
-- 5
select is(
  (select count(*)::int from client_members
    where company_id = '00000000-0000-0000-0000-00000000000b'),
  0,
  'admin A sees no members of company B'
);
-- 6
select is(
  (select count(*)::int from client_activity
    where company_id = '00000000-0000-0000-0000-00000000000b'),
  0,
  'admin A sees no activity of company B'
);
-- 7
select ok(
  (select count(*) from client_activity
    where company_id = '00000000-0000-0000-0000-00000000000a') >= 1,
  'admin A sees the activity of company A'
);
-- 8
select ok(
  has_client_permission('00000000-0000-0000-0000-00000000000a', 'manage_team'),
  'admin A has manage_team on company A'
);
-- 9
select ok(
  not has_client_permission('00000000-0000-0000-0000-00000000000b', 'manage_team'),
  'admin A has no permission on company B'
);
-- 10
select ok(
  pg_temp.fails($$select invite_client_employee(
    '00000000-0000-0000-0000-00000000000b', 'intruso@example.com', array['publish_loads'])$$),
  'admin A cannot invite employees into company B'
);

-- Invitación válida: el token no se guarda en claro
create temp table inv_result as
  select invite_client_employee(
    '00000000-0000-0000-0000-00000000000a',
    'invitado.a@example.com',
    array['publish_loads','review_trips']
  ) as r;
grant select on inv_result to public;

reset role;

-- 11
select ok(
  (select r ? 'token' from inv_result),
  'invite_client_employee returns a private token'
);
-- 12
select is(
  (select count(*)::int from client_invitations
    where token_hash = (select r->>'token' from inv_result)),
  0,
  'the raw token is not stored in client_invitations'
);
-- 13
select ok(
  (select expires_at > now() from client_invitations
    where email = 'invitado.a@example.com'),
  'the new invitation has a future expiry'
);
-- 14
select ok(
  (select count(*) from client_activity
    where company_id = '00000000-0000-0000-0000-00000000000a'
      and actor_user_id = '00000000-0000-0000-0000-0000000000a1') >= 2,
  'inviting an employee writes to client_activity'
);

-- ---------------------------------------------------------------------------
-- Empleado sin manage_team
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
set local role authenticated;

-- 15
select ok(
  pg_temp.fails($$select invite_client_employee(
    '00000000-0000-0000-0000-00000000000a', 'x@example.com', array['publish_loads'])$$),
  'an employee without manage_team cannot invite'
);

-- Intento de escritura directa (las transiciones son solo por RPC)
update client_members
   set permissions = array['manage_team','view_payments']
 where id = '00000000-0000-0000-0000-0000000001a3';

-- 16
select ok(
  pg_temp.fails($$insert into client_activity (company_id, actor_user_id, event_type, metadata)
    values ('00000000-0000-0000-0000-00000000000a',
            '00000000-0000-0000-0000-0000000000a3', 'load_published', '{}'::jsonb)$$),
  'authenticated users cannot insert into client_activity directly'
);

reset role;

-- 17
select is(
  (select permissions from client_members
    where id = '00000000-0000-0000-0000-0000000001a3'),
  array[]::text[],
  'direct UPDATE on client_members does not change permissions'
);

-- ---------------------------------------------------------------------------
-- Aislamiento: administrador B
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true);
set local role authenticated;

-- 18
select is(
  (select count(*)::int from client_invitations
    where company_id = '00000000-0000-0000-0000-00000000000a'),
  0,
  'admin B sees no invitations of company A'
);
-- 19
select ok(
  pg_temp.fails($$select set_client_member_permissions(
    '00000000-0000-0000-0000-0000000001a2', array['manage_team'])$$),
  'admin B cannot change permissions of a member of company A'
);

reset role;

-- ---------------------------------------------------------------------------
-- Canje: vencida, revocada, válida y reutilizada
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}', true);
set local role authenticated;

-- 20
select ok(
  pg_temp.fails($$select redeem_client_invitation('expired-token')$$),
  'an expired invitation cannot be redeemed'
);
-- 21
select ok(
  pg_temp.fails($$select redeem_client_invitation('revoked-token')$$),
  'a revoked invitation cannot be redeemed'
);
-- 22
select lives_ok(
  $$select redeem_client_invitation('valid-token')$$,
  'a valid invitation can be redeemed'
);

reset role;

-- 23
select is(
  (select status from client_members
    where user_id = '00000000-0000-0000-0000-0000000000a4'
      and company_id = '00000000-0000-0000-0000-00000000000a'),
  'active',
  'redeeming links the employee to the inviting company as active'
);

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a5","role":"authenticated"}', true);
set local role authenticated;

-- 24
select ok(
  pg_temp.fails($$select redeem_client_invitation('valid-token')$$),
  'an already redeemed invitation cannot be reused'
);

reset role;

-- ---------------------------------------------------------------------------
-- Último administrador
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

-- 25
select ok(
  pg_temp.fails($$select deactivate_client_member('00000000-0000-0000-0000-0000000001a1')$$),
  'the last active admin cannot be deactivated'
);
-- 26
select ok(
  pg_temp.fails($$select set_client_member_permissions(
    '00000000-0000-0000-0000-0000000001a1', array['publish_loads'])$$),
  'manage_team cannot be removed from the last admin'
);

reset role;

-- 27
select is(
  (select status from client_members where id = '00000000-0000-0000-0000-0000000001a1'),
  'active',
  'the last admin remains active'
);

-- ---------------------------------------------------------------------------
-- Desactivar y reactivar a un empleado
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

-- 28
select lives_ok(
  $$select deactivate_client_member('00000000-0000-0000-0000-0000000001a2')$$,
  'admin A can deactivate an employee'
);

-- Empleado desactivado pierde acceso
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);

-- 29
select ok(
  not has_client_permission('00000000-0000-0000-0000-00000000000a', 'publish_loads'),
  'a deactivated employee loses their permissions'
);
-- 30
select is(
  (select count(*)::int from client_activity
    where company_id = '00000000-0000-0000-0000-00000000000a'),
  0,
  'a deactivated employee no longer sees company activity'
);

-- Reactivación
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);

-- 31
select lives_ok(
  $$select reactivate_client_member('00000000-0000-0000-0000-0000000001a2')$$,
  'admin A can reactivate an employee'
);

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);

-- 32
select ok(
  has_client_permission('00000000-0000-0000-0000-00000000000a', 'publish_loads'),
  'a reactivated employee recovers their permissions'
);

reset role;

select * from finish();

rollback;