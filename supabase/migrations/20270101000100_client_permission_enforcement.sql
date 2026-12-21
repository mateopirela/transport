-- Client permission enforcement.
--
-- Assumptions (from 20270101000000_client_team.sql and the core schema):
--   public.client_members(company_id, user_id, status, permissions text[])
--   public.client_invitations(company_id, ...)
--   public.client_activity(company_id, actor_user_id, event_type, entity_type, entity_id, metadata)
--   public.loads(id, company_id, status)
-- Tables that may not exist yet (trips, wallet tables) are guarded and skipped when absent.
--
-- Approach: a single permission function, RESTRICTIVE policies (they AND with the
-- existing policies, so the Logistics and Admin flows are untouched) and triggers
-- that re-check the permission inside the database and write to client_activity.

-- ---------------------------------------------------------------------------
-- Core helpers
-- ---------------------------------------------------------------------------

create or replace function public.has_client_permission(p_company uuid, p_permission text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if p_permission is null
     or p_permission not in ('publish_loads', 'accept_quotes', 'review_trips', 'view_payments', 'manage_team') then
    raise exception 'unknown client permission: %', coalesce(p_permission, '<null>')
      using errcode = '22023';
  end if;

  if auth.uid() is null or p_company is null then
    return false;
  end if;

  return exists (
    select 1
    from public.client_members m
    where m.company_id = p_company
      and m.user_id = auth.uid()
      and m.status = 'active'
      and p_permission = any (m.permissions)
  );
end;
$$;

create or replace function public.is_client_member(p_company uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select auth.uid() is not null
    and p_company is not null
    and exists (
      select 1
      from public.client_members m
      where m.company_id = p_company
        and m.user_id = auth.uid()
    );
$$;

-- True when the caller is not a client member of the company (other policies decide)
-- or is a client member holding the permission. Deactivated members never pass.
create or replace function public.client_permission_gate(p_company uuid, p_permission text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select not public.is_client_member(p_company)
      or public.has_client_permission(p_company, p_permission);
$$;

-- For RPCs: raises when a client member lacks the permission.
create or replace function public.assert_client_permission(p_company uuid, p_permission text)
returns void
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.client_permission_gate(p_company, p_permission) then
    raise exception 'missing_permission'
      using errcode = '42501', hint = p_permission;
  end if;
end;
$$;

create or replace function public.load_company_id(p_load uuid)
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select l.company_id from public.loads l where l.id = p_load;
$$;

revoke all on function public.has_client_permission(uuid, text) from public;
revoke all on function public.is_client_member(uuid) from public;
revoke all on function public.client_permission_gate(uuid, text) from public;
revoke all on function public.assert_client_permission(uuid, text) from public;
revoke all on function public.load_company_id(uuid) from public;
grant execute on function public.has_client_permission(uuid, text) to authenticated;
grant execute on function public.is_client_member(uuid) to authenticated;
grant execute on function public.client_permission_gate(uuid, text) to authenticated;
grant execute on function public.assert_client_permission(uuid, text) to authenticated;
grant execute on function public.load_company_id(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Activity logging helper (triggers only; no direct grants)
-- ---------------------------------------------------------------------------

create or replace function public.log_client_event(
  p_company uuid,
  p_event_type text,
  p_entity_type text,
  p_entity_id uuid,
  p_metadata jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- Only actions performed by a client member are part of the client history.
  if not public.is_client_member(p_company) then
    return;
  end if;

  insert into public.client_activity (company_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (p_company, auth.uid(), p_event_type, p_entity_type, p_entity_id, coalesce(p_metadata, '{}'::jsonb));
end;
$$;

revoke all on function public.log_client_event(uuid, text, text, uuid, jsonb) from public;

-- ---------------------------------------------------------------------------
-- Loads: publish_loads on insert, accept_quotes on quote acceptance
-- ---------------------------------------------------------------------------

create or replace function public.loads_enforce_client_permissions()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    perform public.assert_client_permission(new.company_id, 'publish_loads');
  elsif tg_op = 'UPDATE' then
    if new.status is distinct from old.status and new.status = 'quote_accepted' then
      perform public.assert_client_permission(new.company_id, 'accept_quotes');
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.loads_log_client_activity()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    perform public.log_client_event(
      new.company_id, 'load_published', 'load', new.id,
      jsonb_build_object('status', new.status)
    );
  elsif tg_op = 'UPDATE'
        and new.status is distinct from old.status
        and new.status = 'quote_accepted' then
    perform public.log_client_event(
      new.company_id, 'quote_accepted', 'load', new.id,
      jsonb_build_object('from_status', old.status, 'to_status', new.status)
    );
  end if;
  return new;
end;
$$;

drop trigger if exists loads_enforce_client_permissions on public.loads;
create trigger loads_enforce_client_permissions
  before insert or update of status on public.loads
  for each row execute function public.loads_enforce_client_permissions();

drop trigger if exists loads_log_client_activity on public.loads;
create trigger loads_log_client_activity
  after insert or update of status on public.loads
  for each row execute function public.loads_log_client_activity();

-- ---------------------------------------------------------------------------
-- Restrictive policies (applied only where the table and columns exist)
-- ---------------------------------------------------------------------------

do $$
declare
  r record;
  v_expr text;
  v_policy text;
begin
  for r in
    select * from (values
      -- table,               command,  permission
      ('loads',               'insert', 'publish_loads'),
      ('trips',               'select', 'review_trips'),
      ('payments',            'select', 'view_payments'),
      ('invoices',            'select', 'view_payments'),
      ('client_invoices',     'select', 'view_payments'),
      ('wallet_transactions', 'select', 'view_payments'),
      ('client_invitations',  'select', 'manage_team')
    ) as t(tbl, cmd, perm)
  loop
    if to_regclass(format('public.%I', r.tbl)) is null then
      raise notice 'skipping %: table not found', r.tbl;
      continue;
    end if;

    if exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = r.tbl and column_name = 'company_id'
    ) then
      v_expr := format('public.client_permission_gate(company_id, %L)', r.perm);
    elsif exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = r.tbl and column_name = 'load_id'
    ) then
      v_expr := format('public.client_permission_gate(public.load_company_id(load_id), %L)', r.perm);
    else
      raise notice 'skipping %: no company_id or load_id column', r.tbl;
      continue;
    end if;

    v_policy := format('client_permission_%s_%s', r.perm, r.cmd);
    execute format('drop policy if exists %I on public.%I', v_policy, r.tbl);

    if r.cmd = 'insert' then
      execute format(
        'create policy %I on public.%I as restrictive for insert to authenticated with check (%s)',
        v_policy, r.tbl, v_expr
      );
    else
      execute format(
        'create policy %I on public.%I as restrictive for select to authenticated using (%s)',
        v_policy, r.tbl, v_expr
      );
    end if;
  end loop;
end;
$$;

-- Team members: each member sees their own row; seeing the rest requires manage_team.
do $$
begin
  if to_regclass('public.client_members') is not null then
    drop policy if exists client_permission_manage_team_members_select on public.client_members;
    create policy client_permission_manage_team_members_select
      on public.client_members
      as restrictive
      for select
      to authenticated
      using (
        user_id = auth.uid()
        or public.client_permission_gate(company_id, 'manage_team')
      );
  end if;
end;
$$;

-- Team history: manage_team required for client members.
do $$
begin
  if to_regclass('public.client_activity') is not null then
    drop policy if exists client_permission_manage_team_activity_select on public.client_activity;
    create policy client_permission_manage_team_activity_select
      on public.client_activity
      as restrictive
      for select
      to authenticated
      using (public.client_permission_gate(company_id, 'manage_team'));
  end if;
end;
$$;