-- Prueba SQL del canje de invitación de empleados del cliente en el Postgres de AWS.
-- Se ejecuta como superusuario contra una base con infra/postgres/compat/12_client_invitations.sql aplicado.
-- Contrato probado:
--   public.client_invitations(id, company_id, email, token_hash, permissions, expires_at,
--                             revoked_at, redeemed_at, redeemed_by, invited_by)
--   public.client_members(company_id, cognito_sub, role, status, permissions)
--   public.redeem_client_invitation(p_token text, p_cognito_sub text, p_email text) returns uuid
-- Todo corre dentro de una transacción que termina en ROLLBACK.

\set ON_ERROR_STOP on

BEGIN;

-- Las FK a tablas de empresa/usuario no son parte de lo que se prueba aquí.
SET LOCAL session_replication_role = replica;

CREATE FUNCTION pg_temp.token_hash(p_token text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
$$;

CREATE FUNCTION pg_temp.expect_error(p_sql text, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'ok - %', p_label;
    RETURN;
  END;
  RAISE EXCEPTION 'FAIL - % (se esperaba un error)', p_label;
END;
$$;

-- Fixtures: dos empresas y cuatro invitaciones (vigente, vencida, revocada, reutilizable una vez).
INSERT INTO public.client_invitations
  (id, company_id, email, token_hash, permissions, expires_at, revoked_at, redeemed_at, invited_by)
VALUES
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c1',
   'empleado@cliente.test', pg_temp.token_hash('tok-valid'),
   ARRAY['publish_loads','review_trips'], now() + interval '3 days', NULL, NULL,
   '00000000-0000-0000-0000-0000000000f1'),
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000c1',
   'vencido@cliente.test', pg_temp.token_hash('tok-expired'),
   ARRAY['view_payments'], now() - interval '1 minute', NULL, NULL,
   '00000000-0000-0000-0000-0000000000f1'),
  ('00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-0000000000c2',
   'revocado@cliente.test', pg_temp.token_hash('tok-revoked'),
   ARRAY['publish_loads'], now() + interval '3 days', now(), NULL,
   '00000000-0000-0000-0000-0000000000f2');

-- 1. El token nunca se guarda en claro.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.client_invitations
    WHERE token_hash IN ('tok-valid', 'tok-expired', 'tok-revoked')
  ) THEN
    RAISE EXCEPTION 'FAIL - token guardado en claro';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'client_invitations' AND column_name = 'token'
  ) THEN
    RAISE EXCEPTION 'FAIL - existe una columna token en claro';
  END IF;
  RAISE NOTICE 'ok - el token se guarda solo como hash';
END;
$$;

-- 2. Canje válido: vincula a la empresa que invitó con los permisos de la invitación.
DO $$
DECLARE
  v_company uuid;
  v_member record;
  v_inv record;
BEGIN
  v_company := public.redeem_client_invitation('tok-valid', 'cognito-sub-1', 'empleado@cliente.test');

  IF v_company IS DISTINCT FROM '00000000-0000-0000-0000-0000000000c1'::uuid THEN
    RAISE EXCEPTION 'FAIL - el canje devolvió la empresa equivocada: %', v_company;
  END IF;

  SELECT * INTO v_member FROM public.client_members
  WHERE company_id = v_company AND cognito_sub = 'cognito-sub-1';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FAIL - no se creó el miembro';
  END IF;
  IF v_member.status <> 'active' THEN
    RAISE EXCEPTION 'FAIL - el miembro debe quedar activo, quedó %', v_member.status;
  END IF;
  IF v_member.role = 'admin' THEN
    RAISE EXCEPTION 'FAIL - un empleado invitado no puede ser administrador principal';
  END IF;
  IF NOT (v_member.permissions @> ARRAY['publish_loads','review_trips']
          AND v_member.permissions <@ ARRAY['publish_loads','review_trips']) THEN
    RAISE EXCEPTION 'FAIL - permisos distintos a los de la invitación: %', v_member.permissions;
  END IF;

  SELECT * INTO v_inv FROM public.client_invitations
  WHERE id = '00000000-0000-0000-0000-0000000000a1';
  IF v_inv.redeemed_at IS NULL THEN
    RAISE EXCEPTION 'FAIL - la invitación no quedó marcada como canjeada';
  END IF;

  RAISE NOTICE 'ok - canje válido vincula al empleado con la empresa y sus permisos';
END;
$$;

-- 3. Una invitación canjeada no se puede reutilizar (ni por otro usuario).
SELECT pg_temp.expect_error(
  $$SELECT public.redeem_client_invitation('tok-valid', 'cognito-sub-2', 'empleado@cliente.test')$$,
  'invitación reutilizada es rechazada');

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.client_members WHERE cognito_sub = 'cognito-sub-2') THEN
    RAISE EXCEPTION 'FAIL - la reutilización creó un miembro';
  END IF;
  RAISE NOTICE 'ok - la reutilización no crea miembros';
END;
$$;

-- 4. Invitación vencida.
SELECT pg_temp.expect_error(
  $$SELECT public.redeem_client_invitation('tok-expired', 'cognito-sub-3', 'vencido@cliente.test')$$,
  'invitación vencida es rechazada');

-- 5. Invitación revocada.
SELECT pg_temp.expect_error(
  $$SELECT public.redeem_client_invitation('tok-revoked', 'cognito-sub-4', 'revocado@cliente.test')$$,
  'invitación revocada es rechazada');

-- 6. Token desconocido.
SELECT pg_temp.expect_error(
  $$SELECT public.redeem_client_invitation('tok-unknown', 'cognito-sub-5', 'nadie@cliente.test')$$,
  'token desconocido es rechazado');

-- 7. El hash del token no sirve como token (no se canjea con el valor almacenado).
SELECT pg_temp.expect_error(
  format(
    $$SELECT public.redeem_client_invitation(%L, 'cognito-sub-6', 'empleado@cliente.test')$$,
    pg_temp.token_hash('tok-valid')),
  'el hash almacenado no sirve como token');

-- 8. Ninguno de los intentos fallidos dejó miembros ni canjes.
DO $$
DECLARE
  v_members int;
  v_redeemed int;
BEGIN
  SELECT count(*) INTO v_members FROM public.client_members
  WHERE cognito_sub IN ('cognito-sub-2','cognito-sub-3','cognito-sub-4','cognito-sub-5','cognito-sub-6');
  IF v_members <> 0 THEN
    RAISE EXCEPTION 'FAIL - intentos fallidos crearon % miembros', v_members;
  END IF;

  SELECT count(*) INTO v_redeemed FROM public.client_invitations
  WHERE redeemed_at IS NOT NULL;
  IF v_redeemed <> 1 THEN
    RAISE EXCEPTION 'FAIL - se esperaba 1 invitación canjeada, hay %', v_redeemed;
  END IF;

  RAISE NOTICE 'ok - los intentos fallidos no dejan efectos';
END;
$$;

ROLLBACK;