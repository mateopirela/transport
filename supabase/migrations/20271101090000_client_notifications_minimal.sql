-- Client notifications reduced to the essentials, in-app + email only, and
-- no direct publishing to carriers by clients (they can only send to Logística).
--
-- Internal load statuses do not change. Only the client-facing labels change
-- ("Contratada" -> "Transportista asignado"), exposed through
-- public.client_load_status_label().

-- ---------------------------------------------------------------------------
-- 1. Notification types that clients must no longer receive
-- ---------------------------------------------------------------------------

create table if not exists public.client_notification_blocklist (
  type text primary key,
  reason text not null
);

comment on table public.client_notification_blocklist is
  'Notification types that are never generated for clients (overdue payments, repetitive or low-relevance reminders).';

alter table public.client_notification_blocklist enable row level security;

drop policy if exists client_notification_blocklist_read on public.client_notification_blocklist;
create policy client_notification_blocklist_read
  on public.client_notification_blocklist
  for select
  to authenticated
  using (true);

-- No insert/update/delete policies: only migrations and the service role change it.

insert into public.client_notification_blocklist (type, reason)
values
  ('payment_overdue', 'overdue payments are not a client notification'),
  ('payment_reminder', 'repetitive reminder'),
  ('payment_due_soon', 'repetitive reminder'),
  ('document_expiring_soon', 'replaced by document needs correction or renewal'),
  ('load_reminder', 'repetitive reminder'),
  ('quote_reminder', 'repetitive reminder'),
  ('weekly_digest', 'low relevance'),
  ('marketing', 'low relevance')
on conflict (type) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------------

create or replace function public.is_client_user(p_user_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result boolean := false;
begin
  if p_user_id is null or to_regclass('public.profiles') is null then
    return false;
  end if;

  execute
    'select exists (select 1 from public.profiles p where p.id = $1 and p.role::text in (''shipper'', ''client''))'
    into v_result
    using p_user_id;

  return coalesce(v_result, false);
end;
$$;

revoke all on function public.is_client_user(uuid) from public;
grant execute on function public.is_client_user(uuid) to authenticated, service_role;

create or replace function public.client_load_status_label(p_status text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_status
    when 'draft' then 'Borrador'
    when 'contracted' then 'Transportista asignado'
    when 'assigned' then 'Transportista asignado'
    when 'in_transit' then 'En viaje'
    when 'delivered' then 'Entregada'
    when 'cancelled' then 'Cancelada'
    else p_status
  end;
$$;

grant execute on function public.client_load_status_label(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Notifications trigger: skip blocked types and browser push for clients
-- ---------------------------------------------------------------------------

create or replace function public.enforce_client_notification_policy()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_user_id uuid;
  v_type text := v_row ->> 'type';
  v_channel text := v_row ->> 'channel';
begin
  begin
    v_user_id := (v_row ->> 'user_id')::uuid;
  exception when others then
    return new;
  end;

  if not public.is_client_user(v_user_id) then
    return new;
  end if;

  -- Blocked types are never generated for clients.
  if v_type is not null and exists (
    select 1 from public.client_notification_blocklist b where b.type = v_type
  ) then
    return null;
  end if;

  -- Browser push is disabled for clients; in-app and email remain.
  if v_channel in ('push', 'web_push', 'browser_push') then
    return null;
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_client_notification_policy() from public;

do $$
begin
  if to_regclass('public.notifications') is not null then
    execute 'drop trigger if exists client_notification_policy on public.notifications';
    execute 'create trigger client_notification_policy
      before insert on public.notifications
      for each row execute function public.enforce_client_notification_policy()';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Loads trigger: a client can never publish directly to carriers
-- ---------------------------------------------------------------------------

create or replace function public.block_client_direct_publish()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_owner_text text := coalesce(v_row ->> 'shipper_id', v_row ->> 'client_id', v_row ->> 'owner_id');
  v_owner uuid;
  v_caller uuid := auth.uid();
begin
  if v_caller is null or v_owner_text is null then
    return new;
  end if;

  if (v_row ->> 'status') is distinct from 'published' then
    return new;
  end if;

  if tg_op = 'UPDATE' and (to_jsonb(old) ->> 'status') is not distinct from 'published' then
    return new;
  end if;

  begin
    v_owner := v_owner_text::uuid;
  exception when others then
    return new;
  end;

  -- Only the owning client acting as themselves is blocked; Logística publishes on their behalf.
  if v_caller = v_owner and public.is_client_user(v_caller) then
    raise exception 'clients cannot publish loads directly; send the load to Logística'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function public.block_client_direct_publish() from public;

do $$
begin
  if to_regclass('public.loads') is not null then
    execute 'drop trigger if exists block_client_direct_publish on public.loads';
    execute 'create trigger block_client_direct_publish
      before insert or update on public.loads
      for each row execute function public.block_client_direct_publish()';
  end if;
end;
$$;