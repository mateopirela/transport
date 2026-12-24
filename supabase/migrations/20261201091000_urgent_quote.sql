-- Item 7: urgent quote request on a load.
-- The client can ask logistics to prioritize the quote of a load. The request is
-- recorded on the load, logistics gets a priority notification, and the event is
-- logged. The existing "48h without carrier" logic is not touched.

-- ---------------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------------

alter table public.loads
  add column if not exists urgent_quote_requested_at timestamptz,
  add column if not exists urgent_quote_requested_by uuid references auth.users (id) on delete set null;

comment on column public.loads.urgent_quote_requested_at is
  'When the client asked for an urgent quote. Set only by request_urgent_quote().';
comment on column public.loads.urgent_quote_requested_by is
  'User who asked for the urgent quote. Set only by request_urgent_quote().';

create index if not exists loads_urgent_quote_requested_at_idx
  on public.loads (urgent_quote_requested_at)
  where urgent_quote_requested_at is not null;

-- ---------------------------------------------------------------------------
-- Guard: the columns can only change through the RPC
-- ---------------------------------------------------------------------------

create or replace function public.guard_urgent_quote_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.urgent_quote_requested_at is distinct from old.urgent_quote_requested_at
      or new.urgent_quote_requested_by is distinct from old.urgent_quote_requested_by)
     and coalesce(current_setting('app.urgent_quote_rpc', true), '') <> 'on' then
    raise exception 'urgent quote fields can only be changed through request_urgent_quote'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists loads_guard_urgent_quote on public.loads;
create trigger loads_guard_urgent_quote
  before update on public.loads
  for each row
  execute function public.guard_urgent_quote_columns();

-- ---------------------------------------------------------------------------
-- RPC: request_urgent_quote(load_id)
-- ---------------------------------------------------------------------------

create or replace function public.request_urgent_quote(p_load_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_company_id uuid;
  v_load public.loads%rowtype;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select p.company_id
    into v_company_id
    from public.profiles p
   where p.id = v_uid;

  select *
    into v_load
    from public.loads l
   where l.id = p_load_id
   for update;

  if not found then
    raise exception 'load not found' using errcode = 'P0002';
  end if;

  -- Only the client that owns the load may request it.
  if v_company_id is null or v_load.client_company_id is distinct from v_company_id then
    raise exception 'only the load client can request an urgent quote'
      using errcode = '42501';
  end if;

  -- Idempotent: a second call is a no-op (no new notification, no new event).
  if v_load.urgent_quote_requested_at is not null then
    return jsonb_build_object(
      'load_id', v_load.id,
      'requested_at', v_load.urgent_quote_requested_at,
      'already_requested', true
    );
  end if;

  -- State check: not allowed on drafts, cancelled loads or loads already moving.
  if v_load.status::text in (
    'draft', 'cancelled', 'canceled', 'expired',
    'assigned', 'in_transit', 'delivered', 'completed'
  ) then
    raise exception 'load status does not allow an urgent quote'
      using errcode = '22023';
  end if;

  perform set_config('app.urgent_quote_rpc', 'on', true);

  update public.loads
     set urgent_quote_requested_at = now(),
         urgent_quote_requested_by = v_uid
   where id = v_load.id
   returning * into v_load;

  perform set_config('app.urgent_quote_rpc', 'off', true);

  -- Priority notification to every logistics user.
  insert into public.notifications (user_id, type, data)
  select p.id,
         'urgent_quote_requested',
         jsonb_build_object(
           'load_id', v_load.id,
           'client_company_id', v_load.client_company_id,
           'requested_at', v_load.urgent_quote_requested_at,
           'priority', 'high'
         )
    from public.profiles p
   where p.role::text in ('logistics', 'admin')
      or p.role::text like 'logistics%';

  -- Event log.
  insert into public.load_events (load_id, actor_id, event_type, payload)
  values (
    v_load.id,
    v_uid,
    'urgent_quote_requested',
    jsonb_build_object('requested_at', v_load.urgent_quote_requested_at)
  );

  return jsonb_build_object(
    'load_id', v_load.id,
    'requested_at', v_load.urgent_quote_requested_at,
    'already_requested', false
  );
end;
$$;

revoke all on function public.request_urgent_quote(uuid) from public;
revoke all on function public.request_urgent_quote(uuid) from anon;
grant execute on function public.request_urgent_quote(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: list_urgent_quote_loads()
-- Logistics listing with the priority flag, oldest request first.
-- ---------------------------------------------------------------------------

create or replace function public.list_urgent_quote_loads()
returns table (
  load_id uuid,
  urgent_quote_requested_at timestamptz,
  urgent_quote_requested_by uuid,
  is_urgent_quote boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not exists (
    select 1
      from public.profiles p
     where p.id = v_uid
       and (p.role::text in ('logistics', 'admin') or p.role::text like 'logistics%')
  ) then
    raise exception 'logistics role required' using errcode = '42501';
  end if;

  return query
  select l.id,
         l.urgent_quote_requested_at,
         l.urgent_quote_requested_by,
         true
    from public.loads l
   where l.urgent_quote_requested_at is not null
   order by l.urgent_quote_requested_at asc;
end;
$$;

revoke all on function public.list_urgent_quote_loads() from public;
revoke all on function public.list_urgent_quote_loads() from anon;
grant execute on function public.list_urgent_quote_loads() to authenticated;