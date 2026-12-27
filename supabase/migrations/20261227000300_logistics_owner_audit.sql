-- L3 · Responsable por carga e historial de actividades (L-D1, L-D4).
--
--   * load_responsibles: who of Logística is in charge of a brokered load. The
--     plan says `responsible_id` on loads; `loads` is readable by the client and
--     the carrier (table-wide grant), so the assignment would leak the staff of
--     Logística to them. It lives in its own table that only Logística reads.
--     Reverting L3 is dropping this table and the RPCs below.
--   * assign_load_responsible: the principal, or an employee with loads.assign,
--     picks the person in charge (or clears it). The person must be the
--     principal or an active employee.
--   * logistics_assignees: the people a load can be assigned to (names).
--   * logistics_employee_activity: the history of what an employee did, read
--     from audit_log filtered by actor. Only the principal; audit_log itself
--     stays closed.
--   * audit_admin_action also records the actions of the employees of Logística
--     (before, only admin and the principal were recorded), so their history
--     is not empty.

-- ---------------------------------------------------------------------------
-- Who is in charge of a load
-- ---------------------------------------------------------------------------
create table public.load_responsibles (
  load_id uuid primary key references public.loads (id) on delete cascade,
  responsible_id uuid not null references public.profiles (id) on delete cascade,
  assigned_by uuid references auth.users (id) on delete set null,
  assigned_at timestamptz not null default now()
);

comment on table public.load_responsibles is
  'The person of Logística in charge of a brokered load (L3). Written only by assign_load_responsible; '
  'read only by Logística, never by the client or the carrier.';

create index load_responsibles_responsible_idx on public.load_responsibles (responsible_id);

revoke all on table public.load_responsibles from public, anon, authenticated;
grant select on table public.load_responsibles to authenticated;
alter table public.load_responsibles enable row level security;

create policy load_responsibles_select
on public.load_responsibles
for select
to authenticated
using (
  (select public.is_admin())
  or (select public.is_logistics())
  or (select public.has_logistics_permission('loads.view'))
  or (select public.has_logistics_permission('loads.assign'))
);

-- ---------------------------------------------------------------------------
-- RPC: the people a load can be assigned to. The principal(s) and every
-- employee (with whether they are still active, to name past assignments).
-- ---------------------------------------------------------------------------
create function public.logistics_assignees()
returns table (user_id uuid, full_name text, is_principal boolean, active boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not (
    public.is_logistics()
    or public.has_logistics_permission('loads.assign')
    or public.has_logistics_permission('loads.view')
  ) then
    raise exception 'only Logística reads its team members' using errcode = '42501';
  end if;
  return query
  select p.id, p.full_name, true, true
  from public.profiles p
  where p.role = 'logistics'
  union all
  select s.user_id, p.full_name, false, s.active
  from public.logistics_staff s
  join public.profiles p on p.id = s.user_id and p.role = 'logistics_employee';
end;
$$;

revoke all on function public.logistics_assignees() from public, anon;
grant execute on function public.logistics_assignees() to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: assign (or clear, with null) the person in charge of a brokered load.
-- ---------------------------------------------------------------------------
create function public.assign_load_responsible(p_load_id uuid, p_responsible_id uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_company uuid;
  v_old public.load_responsibles%rowtype;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not (public.is_logistics() or public.has_logistics_permission('loads.assign')) then
    raise exception 'not allowed to assign the person in charge of a load' using errcode = '42501';
  end if;
  if p_load_id is null then
    raise exception 'load not found' using errcode = 'P0002';
  end if;

  -- Only a brokered load: the ones Logística works on.
  select l.shipper_company_id into v_company
  from public.loads l
  where l.id = p_load_id and l.brokered
  for update;
  if not found then
    raise exception 'load not found' using errcode = 'P0002';
  end if;

  select * into v_old from public.load_responsibles where load_id = p_load_id;

  if p_responsible_id is null then
    if not found then
      return;
    end if;
    delete from public.load_responsibles where load_id = p_load_id;
    insert into public.audit_log (actor_id, action, table_name, record_id, company_id, old_data, new_data)
    values (v_uid, 'delete', 'load_responsibles', p_load_id, v_company,
            jsonb_build_object('load_id', p_load_id, 'responsible_id', v_old.responsible_id), null);
    return;
  end if;

  if not (
    exists (select 1 from public.profiles p where p.id = p_responsible_id and p.role = 'logistics')
    or exists (
      select 1
      from public.logistics_staff s
      join public.profiles p on p.id = s.user_id and p.role = 'logistics_employee'
      where s.user_id = p_responsible_id and s.active
    )
  ) then
    raise exception 'the person in charge must be on the team of Logística' using errcode = '22023';
  end if;

  if found and v_old.responsible_id = p_responsible_id then
    return;
  end if;

  insert into public.load_responsibles (load_id, responsible_id, assigned_by, assigned_at)
  values (p_load_id, p_responsible_id, v_uid, now())
  on conflict (load_id) do update
    set responsible_id = excluded.responsible_id,
        assigned_by = excluded.assigned_by,
        assigned_at = excluded.assigned_at;

  insert into public.audit_log (actor_id, action, table_name, record_id, company_id, old_data, new_data)
  values (
    v_uid,
    case when v_old.load_id is null then 'insert' else 'update' end,
    'load_responsibles', p_load_id, v_company,
    case when v_old.load_id is null then null
         else jsonb_build_object('load_id', p_load_id, 'responsible_id', v_old.responsible_id) end,
    jsonb_build_object('load_id', p_load_id, 'responsible_id', p_responsible_id)
  );
end;
$$;

revoke all on function public.assign_load_responsible(uuid, uuid) from public, anon;
grant execute on function public.assign_load_responsible(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- audit_log: look an employee's actions up by actor.
-- ---------------------------------------------------------------------------
create index audit_log_actor_idx on public.audit_log (actor_id, occurred_at desc, id desc);

-- Same as L1's version in 20261211000200_logistics.sql, except it also records
-- the actions of an active employee of Logística (their actions run through
-- the RPCs the blocks of the wave open to them).
create or replace function public.audit_admin_action()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
begin
  if not (
    public.is_admin()
    or public.is_logistics()
    or exists (
      select 1 from public.logistics_staff s
      where s.user_id = (select auth.uid()) and s.active
    )
  ) then
    return null;
  end if;

  insert into public.audit_log (actor_id, action, table_name, record_id, company_id, old_data, new_data)
  values (
    (select auth.uid()),
    lower(tg_op),
    tg_table_name,
    (v_row ->> 'id')::uuid,
    case tg_table_name
      when 'companies' then (v_row ->> 'id')::uuid
      when 'loads' then (v_row ->> 'shipper_company_id')::uuid
      when 'offers' then (v_row ->> 'shipper_company_id')::uuid
      when 'negotiations' then (v_row ->> 'shipper_company_id')::uuid
      when 'trips' then (v_row ->> 'carrier_company_id')::uuid
      when 'incidents' then (select t.carrier_company_id from public.trips t where t.id = (v_row ->> 'trip_id')::uuid)
      else (v_row ->> 'company_id')::uuid
    end,
    v_old,
    v_new
  );
  return null;
end;
$$;

revoke all on function public.audit_admin_action() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The kind of an audit row, for the filter of the history.
-- ---------------------------------------------------------------------------
create function public.logistics_activity_category(p_table text, p_old jsonb, p_new jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_table in ('loads', 'trips')
         and p_new ->> 'status' = 'cancelled'
         and (p_old ->> 'status') is distinct from 'cancelled' then 'cancellation'
    when p_table = 'load_client_prices' then 'price'
    when p_table = 'loads' and (p_old ->> 'proposed_price_cents') is distinct from (p_new ->> 'proposed_price_cents')
         and p_old is not null then 'price'
    when p_table in ('offers', 'negotiations') then 'offer'
    when p_table = 'documents' then 'document'
    when p_table = 'load_responsibles' then 'assignment'
    when p_table in ('logistics_staff', 'logistics_permissions') then 'team'
    when p_table = 'companies' then 'directory'
    when p_table in ('loads', 'trips', 'incidents') then 'operation'
    else 'other'
  end;
$$;

revoke all on function public.logistics_activity_category(text, jsonb, jsonb) from public, anon, authenticated;

-- Only the scalar fields the history shows; never a whole row.
create function public.logistics_activity_detail(p_data jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case when p_data is null then null else coalesce((
    select jsonb_object_agg(e.key, e.value)
    from jsonb_each(p_data) e
    where e.key in (
      'status', 'status_reason', 'cancellation_reason', 'client_price_cents', 'target_price_cents',
      'proposed_price_cents', 'agreed_price_cents', 'amount_cents', 'responsible_id', 'load_id', 'trip_id',
      'active', 'permissions', 'owner_type', 'rejection_reason'
    )
  ), '{}'::jsonb) end;
$$;

revoke all on function public.logistics_activity_detail(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- RPC: the history of an employee. Newest first, keyset pagination on
-- (occurred_at, id). Only the principal, with the second factor.
-- ---------------------------------------------------------------------------
create function public.logistics_employee_activity(
  p_user_id uuid,
  p_category text default null,
  p_limit integer default 50,
  p_before_at timestamptz default null,
  p_before_id uuid default null
)
returns table (
  id uuid,
  occurred_at timestamptz,
  action text,
  table_name text,
  record_id uuid,
  company_id uuid,
  category text,
  before_data jsonb,
  after_data jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not public.is_logistics() then
    raise exception 'only the principal of Logística reads the activity of the team' using errcode = '42501';
  end if;
  if p_category is not null
     and p_category not in ('price', 'offer', 'document', 'cancellation', 'assignment', 'team', 'directory', 'operation', 'other') then
    raise exception 'unknown activity category' using errcode = '22023';
  end if;
  if not exists (select 1 from public.logistics_staff s where s.user_id = p_user_id) then
    raise exception 'employee not found' using errcode = 'P0002';
  end if;

  return query
  select a.id, a.occurred_at, a.action, a.table_name, a.record_id, a.company_id, a.category,
         public.logistics_activity_detail(a.old_data), public.logistics_activity_detail(a.new_data)
  from (
    select l.*, public.logistics_activity_category(l.table_name, l.old_data, l.new_data) as category
    from public.audit_log l
    where l.actor_id = p_user_id
      and (
        p_before_at is null
        or (l.occurred_at, l.id) < (p_before_at, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
      )
  ) a
  where p_category is null or a.category = p_category
  order by a.occurred_at desc, a.id desc
  limit v_limit;
end;
$$;

revoke all on function public.logistics_employee_activity(uuid, text, integer, timestamptz, uuid) from public, anon;
grant execute on function public.logistics_employee_activity(uuid, text, integer, timestamptz, uuid) to authenticated;
