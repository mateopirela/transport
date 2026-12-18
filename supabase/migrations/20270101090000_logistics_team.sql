-- Bloque Equipo: personal de Logística, invitaciones con vencimiento y bitácora de acciones.
-- Las tablas son de solo lectura para los clientes; todas las transiciones pasan por RPC.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.logistics_staff (
  user_id uuid primary key references auth.users (id) on delete cascade,
  is_primary boolean not null default false,
  active boolean not null default true,
  permissions jsonb not null default '{"loads": false, "trips": false, "directory": false, "finance": false}'::jsonb,
  -- null = sin límite (perfil principal). Porcentajes sobre la tarifa/margen vigente.
  max_rate_change_pct numeric(5, 2),
  max_margin_change_pct numeric(5, 2),
  invited_by uuid references auth.users (id) on delete set null,
  deactivated_at timestamptz,
  deactivated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint logistics_staff_permissions_object check (jsonb_typeof(permissions) = 'object'),
  constraint logistics_staff_rate_limit_range check (
    max_rate_change_pct is null or (max_rate_change_pct >= 0 and max_rate_change_pct <= 100)
  ),
  constraint logistics_staff_margin_limit_range check (
    max_margin_change_pct is null or (max_margin_change_pct >= 0 and max_margin_change_pct <= 100)
  ),
  constraint logistics_staff_deactivation_consistent check (
    (active and deactivated_at is null) or (not active and deactivated_at is not null)
  )
);

create index logistics_staff_active_idx on public.logistics_staff (active);

create table public.logistics_invitations (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  full_name text not null,
  phone text not null,
  token_hash text not null,
  permissions jsonb not null default '{"loads": false, "trips": false, "directory": false, "finance": false}'::jsonb,
  max_rate_change_pct numeric(5, 2) not null default 0,
  max_margin_change_pct numeric(5, 2) not null default 0,
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid references auth.users (id) on delete set null,
  revoked_at timestamptz,
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint logistics_invitations_token_hash_format check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint logistics_invitations_email_format check (
    email = lower(email) and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
  ),
  constraint logistics_invitations_permissions_object check (jsonb_typeof(permissions) = 'object'),
  constraint logistics_invitations_rate_limit_range check (
    max_rate_change_pct >= 0 and max_rate_change_pct <= 100
  ),
  constraint logistics_invitations_margin_limit_range check (
    max_margin_change_pct >= 0 and max_margin_change_pct <= 100
  ),
  constraint logistics_invitations_not_used_and_revoked check (
    not (used_at is not null and revoked_at is not null)
  )
);

create unique index logistics_invitations_token_hash_key
  on public.logistics_invitations (token_hash);

-- Una sola invitación pendiente por correo.
create unique index logistics_invitations_pending_email_key
  on public.logistics_invitations (email)
  where used_at is null and revoked_at is null;

create index logistics_invitations_created_by_idx
  on public.logistics_invitations (created_by, created_at desc);

create table public.logistics_action_log (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users (id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint logistics_action_log_detail_object check (jsonb_typeof(detail) = 'object')
);

create index logistics_action_log_created_idx on public.logistics_action_log (created_at desc);
create index logistics_action_log_actor_idx on public.logistics_action_log (actor_id, created_at desc);
create index logistics_action_log_entity_idx on public.logistics_action_log (entity_type, entity_id);

-- La bitácora es inmutable.
create or replace function public.logistics_action_log_immutable()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception 'logistics_action_log is append-only' using errcode = '42501';
end;
$$;

create trigger logistics_action_log_no_update
  before update or delete on public.logistics_action_log
  for each row execute function public.logistics_action_log_immutable();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- True si el usuario actual es el perfil principal activo de Logística.
create or replace function public.is_logistics_primary()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.logistics_staff s
    where s.user_id = auth.uid()
      and s.active
      and s.is_primary
  );
$$;

-- Permisos: loads, trips, directory, finance (perfil principal: todos) y team (solo principal).
create or replace function public.has_logistics_permission(perm text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    (
      select case
        when perm = 'team' then s.is_primary
        when perm in ('loads', 'trips', 'directory', 'finance')
          then s.is_primary or coalesce(s.permissions ->> perm, 'false') = 'true'
        else false
      end
      from public.logistics_staff s
      where s.user_id = auth.uid()
        and s.active
    ),
    false
  );
$$;

-- Inserta en la bitácora. Solo la invocan otros RPC (no se expone a clientes).
create or replace function public.log_logistics_action(
  p_actor uuid,
  p_action text,
  p_entity_type text,
  p_entity_id text,
  p_detail jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  insert into public.logistics_action_log (actor_id, action, entity_type, entity_id, detail)
  values (p_actor, p_action, p_entity_type, p_entity_id, coalesce(p_detail, '{}'::jsonb));
$$;

-- Valida y normaliza el JSON de permisos de un empleado.
create or replace function public.normalize_logistics_permissions(p_permissions jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  v_key text;
  v_value jsonb;
  v_result jsonb := '{"loads": false, "trips": false, "directory": false, "finance": false}'::jsonb;
begin
  if p_permissions is null then
    return v_result;
  end if;
  if jsonb_typeof(p_permissions) <> 'object' then
    raise exception 'invalid_permissions' using errcode = '22023';
  end if;

  for v_key, v_value in select * from jsonb_each(p_permissions) loop
    if v_key not in ('loads', 'trips', 'directory', 'finance') then
      raise exception 'invalid_permissions' using errcode = '22023';
    end if;
    if jsonb_typeof(v_value) <> 'boolean' then
      raise exception 'invalid_permissions' using errcode = '22023';
    end if;
    v_result := jsonb_set(v_result, array[v_key], v_value);
  end loop;

  return v_result;
end;
$$;

-- Devuelve el id del perfil principal activo o falla.
create or replace function public.require_logistics_primary()
returns uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not public.is_logistics_primary() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return auth.uid();
end;
$$;

-- ---------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------

-- El servidor genera el token, guarda solo su hash (sha256 hex) y entrega el enlace.
create or replace function public.invite_logistics_employee(
  p_email text,
  p_full_name text,
  p_phone text,
  p_token_hash text,
  p_expires_at timestamptz default (now() + interval '7 days'),
  p_permissions jsonb default '{}'::jsonb,
  p_max_rate_change_pct numeric default 0,
  p_max_margin_change_pct numeric default 0
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := public.require_logistics_primary();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_name text := btrim(coalesce(p_full_name, ''));
  v_phone text := btrim(coalesce(p_phone, ''));
  v_permissions jsonb := public.normalize_logistics_permissions(p_permissions);
  v_id uuid;
begin
  if v_name = '' or v_phone = '' then
    raise exception 'invalid_invitation_data' using errcode = '22023';
  end if;
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'invalid_email' using errcode = '22023';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_token_hash' using errcode = '22023';
  end if;
  if p_expires_at is null or p_expires_at <= now() or p_expires_at > now() + interval '30 days' then
    raise exception 'invalid_expiration' using errcode = '22023';
  end if;
  if coalesce(p_max_rate_change_pct, 0) < 0 or coalesce(p_max_rate_change_pct, 0) > 100
     or coalesce(p_max_margin_change_pct, 0) < 0 or coalesce(p_max_margin_change_pct, 0) > 100 then
    raise exception 'invalid_limits' using errcode = '22023';
  end if;

  -- Una nueva invitación reemplaza a la pendiente del mismo correo.
  update public.logistics_invitations
  set revoked_at = now()
  where email = v_email
    and used_at is null
    and revoked_at is null;

  insert into public.logistics_invitations (
    email, full_name, phone, token_hash, permissions,
    max_rate_change_pct, max_margin_change_pct, expires_at, created_by
  )
  values (
    v_email, v_name, v_phone, p_token_hash, v_permissions,
    coalesce(p_max_rate_change_pct, 0), coalesce(p_max_margin_change_pct, 0),
    p_expires_at, v_actor
  )
  returning id into v_id;

  perform public.log_logistics_action(
    v_actor,
    'invite_employee',
    'logistics_invitation',
    v_id::text,
    jsonb_build_object(
      'email', v_email,
      'expires_at', p_expires_at,
      'permissions', v_permissions,
      'max_rate_change_pct', coalesce(p_max_rate_change_pct, 0),
      'max_margin_change_pct', coalesce(p_max_margin_change_pct, 0)
    )
  );

  return v_id;
end;
$$;

create or replace function public.revoke_logistics_invitation(p_invitation_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := public.require_logistics_primary();
  v_email text;
begin
  update public.logistics_invitations
  set revoked_at = now()
  where id = p_invitation_id
    and used_at is null
    and revoked_at is null
  returning email into v_email;

  if not found then
    raise exception 'invitation_not_pending' using errcode = 'P0002';
  end if;

  perform public.log_logistics_action(
    v_actor,
    'revoke_invitation',
    'logistics_invitation',
    p_invitation_id::text,
    jsonb_build_object('email', v_email)
  );
end;
$$;

-- Lo invoca solo el backend (service role) tras crear la cuenta del empleado.
create or replace function public.redeem_logistics_invitation(
  p_token_hash text,
  p_user_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_inv public.logistics_invitations%rowtype;
begin
  if p_user_id is null or p_token_hash is null then
    raise exception 'invalid_invitation' using errcode = '22023';
  end if;

  select * into v_inv
  from public.logistics_invitations
  where token_hash = p_token_hash
  for update;

  if not found then
    raise exception 'invalid_invitation' using errcode = 'P0002';
  end if;
  if v_inv.revoked_at is not null then
    raise exception 'invitation_revoked' using errcode = 'P0001';
  end if;
  if v_inv.used_at is not null then
    raise exception 'invitation_used' using errcode = 'P0001';
  end if;
  if v_inv.expires_at <= now() then
    raise exception 'invitation_expired' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.logistics_staff where user_id = p_user_id) then
    raise exception 'already_staff' using errcode = '23505';
  end if;

  insert into public.logistics_staff (
    user_id, is_primary, active, permissions,
    max_rate_change_pct, max_margin_change_pct, invited_by
  )
  values (
    p_user_id, false, true, v_inv.permissions,
    v_inv.max_rate_change_pct, v_inv.max_margin_change_pct, v_inv.created_by
  );

  update public.logistics_invitations
  set used_at = now(), used_by = p_user_id
  where id = v_inv.id;

  perform public.log_logistics_action(
    p_user_id,
    'redeem_invitation',
    'logistics_invitation',
    v_inv.id::text,
    jsonb_build_object('invited_by', v_inv.created_by)
  );

  return p_user_id;
end;
$$;

create or replace function public.set_logistics_permissions(
  p_user_id uuid,
  p_permissions jsonb,
  p_max_rate_change_pct numeric,
  p_max_margin_change_pct numeric
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := public.require_logistics_primary();
  v_target public.logistics_staff%rowtype;
  v_permissions jsonb := public.normalize_logistics_permissions(p_permissions);
begin
  if p_max_rate_change_pct is null or p_max_rate_change_pct < 0 or p_max_rate_change_pct > 100
     or p_max_margin_change_pct is null or p_max_margin_change_pct < 0 or p_max_margin_change_pct > 100 then
    raise exception 'invalid_limits' using errcode = '22023';
  end if;

  select * into v_target
  from public.logistics_staff
  where user_id = p_user_id
  for update;

  if not found then
    raise exception 'employee_not_found' using errcode = 'P0002';
  end if;
  if v_target.is_primary then
    raise exception 'cannot_edit_primary' using errcode = '42501';
  end if;

  update public.logistics_staff
  set permissions = v_permissions,
      max_rate_change_pct = p_max_rate_change_pct,
      max_margin_change_pct = p_max_margin_change_pct,
      updated_at = now()
  where user_id = p_user_id;

  perform public.log_logistics_action(
    v_actor,
    'set_permissions',
    'logistics_staff',
    p_user_id::text,
    jsonb_build_object(
      'before', jsonb_build_object(
        'permissions', v_target.permissions,
        'max_rate_change_pct', v_target.max_rate_change_pct,
        'max_margin_change_pct', v_target.max_margin_change_pct
      ),
      'after', jsonb_build_object(
        'permissions', v_permissions,
        'max_rate_change_pct', p_max_rate_change_pct,
        'max_margin_change_pct', p_max_margin_change_pct
      )
    )
  );
end;
$$;

create or replace function public.deactivate_logistics_employee(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := public.require_logistics_primary();
  v_target public.logistics_staff%rowtype;
begin
  select * into v_target
  from public.logistics_staff
  where user_id = p_user_id
  for update;

  if not found then
    raise exception 'employee_not_found' using errcode = 'P0002';
  end if;
  if v_target.is_primary or p_user_id = v_actor then
    raise exception 'cannot_deactivate_primary' using errcode = '42501';
  end if;
  if not v_target.active then
    raise exception 'employee_already_inactive' using errcode = 'P0001';
  end if;

  update public.logistics_staff
  set active = false,
      deactivated_at = now(),
      deactivated_by = v_actor,
      updated_at = now()
  where user_id = p_user_id;

  perform public.log_logistics_action(
    v_actor,
    'deactivate_employee',
    'logistics_staff',
    p_user_id::text,
    '{}'::jsonb
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS y permisos
-- ---------------------------------------------------------------------------

alter table public.logistics_staff enable row level security;
alter table public.logistics_invitations enable row level security;
alter table public.logistics_action_log enable row level security;

revoke all on public.logistics_staff from anon, authenticated;
revoke all on public.logistics_invitations from anon, authenticated;
revoke all on public.logistics_action_log from anon, authenticated;

grant select on public.logistics_staff to authenticated;
-- token_hash nunca se expone a los clientes.
grant select (
  id, email, full_name, phone, permissions, max_rate_change_pct, max_margin_change_pct,
  expires_at, used_at, used_by, revoked_at, created_by, created_at
) on public.logistics_invitations to authenticated;
grant select on public.logistics_action_log to authenticated;

-- El perfil principal ve a todo el equipo; cada empleado activo, solo su fila.
create policy logistics_staff_select
  on public.logistics_staff
  for select
  to authenticated
  using ((user_id = auth.uid() and active) or public.is_logistics_primary());

create policy logistics_invitations_select_primary
  on public.logistics_invitations
  for select
  to authenticated
  using (public.is_logistics_primary());

create policy logistics_action_log_select_primary
  on public.logistics_action_log
  for select
  to authenticated
  using (public.is_logistics_primary());

-- Sin políticas de insert/update/delete: las escrituras solo ocurren vía RPC.

revoke all on function public.is_logistics_primary() from public;
revoke all on function public.has_logistics_permission(text) from public;
revoke all on function public.log_logistics_action(uuid, text, text, text, jsonb) from public;
revoke all on function public.normalize_logistics_permissions(jsonb) from public;
revoke all on function public.require_logistics_primary() from public;
revoke all on function public.invite_logistics_employee(text, text, text, text, timestamptz, jsonb, numeric, numeric) from public;
revoke all on function public.revoke_logistics_invitation(uuid) from public;
revoke all on function public.redeem_logistics_invitation(text, uuid) from public;
revoke all on function public.set_logistics_permissions(uuid, jsonb, numeric, numeric) from public;
revoke all on function public.deactivate_logistics_employee(uuid) from public;

grant execute on function public.is_logistics_primary() to authenticated;
grant execute on function public.has_logistics_permission(text) to authenticated;
grant execute on function public.invite_logistics_employee(text, text, text, text, timestamptz, jsonb, numeric, numeric) to authenticated;
grant execute on function public.revoke_logistics_invitation(uuid) to authenticated;
grant execute on function public.set_logistics_permissions(uuid, jsonb, numeric, numeric) to authenticated;
grant execute on function public.deactivate_logistics_employee(uuid) to authenticated;

-- Otros RPC de Logística (SECURITY DEFINER) registran acciones con esta función.
grant execute on function public.log_logistics_action(uuid, text, text, text, jsonb) to service_role;
grant execute on function public.redeem_logistics_invitation(text, uuid) to service_role;

comment on table public.logistics_staff is
  'Personal de Logística. Escrituras solo por RPC o service role; el perfil principal administra.';
comment on table public.logistics_invitations is
  'Invitaciones de empleados de Logística: token con hash, vencimiento y un solo uso.';
comment on table public.logistics_action_log is
  'Bitácora inmutable de acciones de Logística (actor, acción, entidad, detalle).';