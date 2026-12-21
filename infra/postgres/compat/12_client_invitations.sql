-- Compatibilidad AWS: invitaciones de empleados del cliente canjeadas con Cognito.
-- Funciona en paralelo a 10_cognito_invitations.sql. En Supabase el canje usa
-- auth.users; aquí la identidad es el `sub` de Cognito (uuid) que la capa de
-- aplicación pasa como p_user_id después de crear o autenticar al usuario.
--
-- Depende de las tablas creadas por la migración 20270101000000_client_team.sql:
--   public.client_members, public.client_invitations, public.client_activity.
-- Todas las funciones son idempotentes (create or replace) y solo se ejecutan
-- mediante el rol de servicio de la aplicación (sin acceso para PUBLIC).

-- Vista previa pública del enlace: no revela datos más allá de lo necesario.
create or replace function public.client_invitation_preview(p_token_hash text)
returns table (
  company_name text,
  email text,
  expires_at timestamptz,
  status text
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    coalesce(to_jsonb(c) ->> 'legal_name', to_jsonb(c) ->> 'name', '') as company_name,
    i.email::text,
    i.expires_at,
    case
      when i.revoked_at is not null then 'revoked'
      when i.accepted_at is not null then 'used'
      when i.expires_at <= now() then 'expired'
      else 'pending'
    end as status
  from public.client_invitations i
  join public.companies c on c.id = i.company_id
  where i.token_hash = p_token_hash
  limit 1;
$$;

-- Canje: vincula al usuario de Cognito con la empresa que lo invitó.
-- Errores (mensaje estable para el mapeo en la aplicación):
--   invitation_not_found, invitation_revoked, invitation_used,
--   invitation_expired, invitation_email_mismatch, already_member.
create or replace function public.redeem_client_invitation(
  p_token_hash text,
  p_user_id uuid,
  p_email text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_inv public.client_invitations%rowtype;
  v_member_id uuid;
begin
  if p_token_hash is null or p_user_id is null or p_email is null then
    raise exception 'invitation_not_found' using errcode = 'P0002';
  end if;

  select * into v_inv
  from public.client_invitations
  where token_hash = p_token_hash
  for update;

  if not found then
    raise exception 'invitation_not_found' using errcode = 'P0002';
  end if;

  if v_inv.revoked_at is not null then
    raise exception 'invitation_revoked' using errcode = 'P0001';
  end if;

  if v_inv.accepted_at is not null then
    raise exception 'invitation_used' using errcode = 'P0001';
  end if;

  if v_inv.expires_at <= now() then
    raise exception 'invitation_expired' using errcode = 'P0001';
  end if;

  if lower(btrim(v_inv.email::text)) <> lower(btrim(p_email)) then
    raise exception 'invitation_email_mismatch' using errcode = 'P0001';
  end if;

  if exists (
    select 1
    from public.client_members m
    where m.company_id = v_inv.company_id
      and m.user_id = p_user_id
  ) then
    raise exception 'already_member' using errcode = 'P0001';
  end if;

  insert into public.client_members (company_id, user_id, role, status, permissions)
  values (v_inv.company_id, p_user_id, 'employee', 'active', v_inv.permissions)
  returning id into v_member_id;

  update public.client_invitations
  set accepted_at = now(),
      accepted_by = p_user_id
  where id = v_inv.id;

  insert into public.client_activity (company_id, actor_id, event_type, subject_id, metadata)
  values (
    v_inv.company_id,
    p_user_id,
    'employee_invited_accepted',
    v_member_id,
    jsonb_build_object('invitation_id', v_inv.id)
  );

  return jsonb_build_object(
    'member_id', v_member_id,
    'company_id', v_inv.company_id
  );
end;
$$;

-- Solo el rol de la aplicación puede llamar estas funciones.
revoke all on function public.client_invitation_preview(text) from public;
revoke all on function public.redeem_client_invitation(text, uuid, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'transport_app') then
    grant execute on function public.client_invitation_preview(text) to transport_app;
    grant execute on function public.redeem_client_invitation(text, uuid, text) to transport_app;
  end if;
end;
$$;