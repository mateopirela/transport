-- Load amendments: state-based edit rules for client loads, plus change requests
-- for major changes that Logística reviews.
--
-- Assumptions about objects created by earlier migrations:
--   public.loads(id, company_id, status, ...), public.trips(load_id, status, ...),
--   public.client_members(company_id, user_id, status),
--   public.client_activity(company_id, actor_id, event_type, subject_type, subject_id, details),
--   public.has_client_permission(company uuid, permission text),
--   public.profiles(id, role).

-- ---------------------------------------------------------------------------
-- Classification helpers
-- ---------------------------------------------------------------------------

-- Editing stage of a load: free | contracted | assigned | locked.
create or replace function public.load_amendment_stage(p_status text, p_has_trip boolean)
returns text
language sql
immutable
as $$
  select case
    when p_status in ('in_transit', 'delivered', 'completed', 'cancelled', 'closed', 'expired')
      then 'locked'
    when p_has_trip or p_status in ('assigned', 'trip_assigned', 'scheduled')
      then 'assigned'
    when p_status in ('quote_accepted', 'accepted', 'offering', 'offered', 'negotiating',
                      'awaiting_offers', 'bidding')
      then 'contracted'
    when p_status in ('draft', 'published', 'open', 'quoting', 'quoted', 'pending_quote',
                      'quote_sent')
      then 'free'
    else 'locked'
  end;
$$;

-- Fields the client may change, and whether a change to each one is "major".
create or replace function public.load_amendment_field_kind(p_field text)
returns text
language sql
immutable
as $$
  select case
    when p_field in (
      'weight_kg', 'cargo_type', 'cargo_description',
      'origin_city', 'origin_state',
      'destination_city', 'destination_state', 'destination_address',
      'destination_lat', 'destination_lng',
      'pickup_at', 'delivery_at',
      'pickup_window_start', 'pickup_window_end',
      'delivery_window_start', 'delivery_window_end'
    ) then 'major'
    when p_field in (
      'origin_address', 'origin_lat', 'origin_lng',
      'notes', 'special_instructions',
      'contact_name', 'contact_phone', 'reference'
    ) then 'minor'
    else null
  end;
$$;

-- True when the caller is Logística or platform admin staff.
create or replace function public.load_change_is_reviewer()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.role::text in ('logistics', 'admin')
  );
$$;

-- ---------------------------------------------------------------------------
-- Table: load_change_requests
-- ---------------------------------------------------------------------------

create table public.load_change_requests (
  id uuid primary key default gen_random_uuid(),
  load_id uuid not null references public.loads (id) on delete cascade,
  company_id uuid not null,
  requested_by uuid not null references auth.users (id),
  stage text not null check (stage in ('contracted', 'assigned')),
  has_trip boolean not null default false,
  changes jsonb not null check (jsonb_typeof(changes) = 'object'),
  previous jsonb not null check (jsonb_typeof(previous) = 'object'),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  review_note text,
  reviewed_by uuid references auth.users (id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint load_change_requests_review_consistency check (
    (status in ('approved', 'rejected') and reviewed_by is not null and reviewed_at is not null)
    or status in ('pending', 'cancelled')
  )
);

create unique index load_change_requests_one_pending_per_load
  on public.load_change_requests (load_id)
  where status = 'pending';

create index load_change_requests_company_idx
  on public.load_change_requests (company_id, created_at desc);

alter table public.load_change_requests enable row level security;

-- Read-only through RLS; every write goes through the RPCs below.
create policy load_change_requests_select_member
  on public.load_change_requests
  for select
  to authenticated
  using (public.has_client_permission(company_id, 'publish_loads'));

create policy load_change_requests_select_reviewer
  on public.load_change_requests
  for select
  to authenticated
  using (public.load_change_is_reviewer());

revoke all on public.load_change_requests from anon, authenticated;
grant select on public.load_change_requests to authenticated;

-- ---------------------------------------------------------------------------
-- Internal helpers (not callable by clients)
-- ---------------------------------------------------------------------------

create or replace function public.log_load_activity(
  p_company_id uuid,
  p_actor_id uuid,
  p_event_type text,
  p_load_id uuid,
  p_details jsonb
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.client_activity
    (company_id, actor_id, event_type, subject_type, subject_id, details)
  values
    (p_company_id, p_actor_id, p_event_type, 'load', p_load_id, coalesce(p_details, '{}'::jsonb));
$$;

-- Applies a whitelisted set of column changes to a load.
create or replace function public.apply_load_changes(p_load_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text;
  v_sets text[] := '{}';
begin
  for v_key in select jsonb_object_keys(p_changes) loop
    if public.load_amendment_field_kind(v_key) is null then
      raise exception 'load_field_not_editable' using errcode = 'P0001';
    end if;
    v_sets := v_sets || format('%I = r.%I', v_key, v_key);
  end loop;

  if coalesce(array_length(v_sets, 1), 0) = 0 then
    return;
  end if;

  if exists (
    select 1
    from information_schema.columns c
    where c.table_schema = 'public'
      and c.table_name = 'loads'
      and c.column_name = 'updated_at'
  ) then
    v_sets := v_sets || 'updated_at = now()';
  end if;

  execute format(
    'update public.loads l set %s from jsonb_populate_record(null::public.loads, $1) r where l.id = $2',
    array_to_string(v_sets, ', ')
  )
  using p_changes, p_load_id;
end;
$$;

-- Best-effort notification to the parties of a load with an assigned trip.
create or replace function public.notify_load_parties(
  p_load_id uuid,
  p_company_id uuid,
  p_title text,
  p_body text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid;
  v_carrier uuid;
  v_trip jsonb;
begin
  begin
    for v_user in
      select m.user_id
      from public.client_members m
      where m.company_id = p_company_id
        and m.status = 'active'
    loop
      insert into public.notifications (user_id, type, title, body, link)
      values (v_user, 'load_changed', p_title, p_body, '/cliente/cargas/' || p_load_id::text);
    end loop;

    select to_jsonb(t) into v_trip
    from public.trips t
    where t.load_id = p_load_id
      and t.status::text <> 'cancelled'
    order by t.created_at desc
    limit 1;

    if v_trip is not null then
      v_carrier := nullif(coalesce(v_trip ->> 'carrier_user_id', v_trip ->> 'carrier_id'), '')::uuid;
      if v_carrier is not null then
        insert into public.notifications (user_id, type, title, body, link)
        values (v_carrier, 'load_changed', p_title, p_body, '/transportista/viajes');
      end if;
    end if;
  exception
    when undefined_table or undefined_column or invalid_text_representation or foreign_key_violation then
      -- Notifications are best-effort and must never block an amendment.
      null;
  end;
end;
$$;

revoke all on function public.log_load_activity(uuid, uuid, text, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.apply_load_changes(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.notify_load_parties(uuid, uuid, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- RPC: update_client_load
-- Returns {outcome: 'applied' | 'review_requested', request_id?, stage, major, diff}
-- ---------------------------------------------------------------------------

create or replace function public.update_client_load(p_load_id uuid, p_changes jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_load public.loads%rowtype;
  v_row jsonb;
  v_key text;
  v_old jsonb;
  v_new jsonb;
  v_diff jsonb := '{}'::jsonb;
  v_previous jsonb := '{}'::jsonb;
  v_effective jsonb := '{}'::jsonb;
  v_major boolean := false;
  v_has_trip boolean;
  v_stage text;
  v_request_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if p_changes is null or jsonb_typeof(p_changes) <> 'object' or p_changes = '{}'::jsonb then
    raise exception 'invalid_changes' using errcode = 'P0001';
  end if;

  select * into v_load from public.loads where id = p_load_id for update;
  if not found then
    raise exception 'load_not_found' using errcode = 'P0002';
  end if;

  if not public.has_client_permission(v_load.company_id, 'publish_loads') then
    raise exception 'missing_permission' using errcode = '42501';
  end if;

  select exists (
    select 1 from public.trips t
    where t.load_id = v_load.id and t.status::text <> 'cancelled'
  ) into v_has_trip;

  v_stage := public.load_amendment_stage(v_load.status::text, v_has_trip);
  if v_stage = 'locked' then
    raise exception 'load_not_editable' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.load_change_requests r
    where r.load_id = v_load.id and r.status = 'pending'
  ) then
    raise exception 'change_request_pending' using errcode = 'P0001';
  end if;

  v_row := to_jsonb(v_load);

  for v_key in select jsonb_object_keys(p_changes) loop
    if public.load_amendment_field_kind(v_key) is null or not (v_row ? v_key) then
      raise exception 'load_field_not_editable' using errcode = 'P0001';
    end if;

    v_old := v_row -> v_key;
    v_new := p_changes -> v_key;

    if v_old is distinct from v_new then
      -- Compare as the column's own type so "10" vs 10 does not create noise.
      v_effective := v_effective || jsonb_build_object(v_key, v_new);
      v_previous := v_previous || jsonb_build_object(v_key, v_old);
      v_diff := v_diff || jsonb_build_object(v_key, jsonb_build_object('from', v_old, 'to', v_new));
      if public.load_amendment_field_kind(v_key) = 'major' then
        v_major := true;
      end if;
    end if;
  end loop;

  if v_effective = '{}'::jsonb then
    raise exception 'no_changes' using errcode = 'P0001';
  end if;

  -- Free stage: apply directly. Contracted/assigned: minor applies, major needs review.
  if v_stage = 'free' or not v_major then
    perform public.apply_load_changes(v_load.id, v_effective);

    perform public.log_load_activity(
      v_load.company_id, v_uid, 'load_modified', v_load.id,
      jsonb_build_object('stage', v_stage, 'major', v_major, 'diff', v_diff)
    );

    if v_stage = 'assigned' then
      perform public.notify_load_parties(
        v_load.id, v_load.company_id,
        'Carga modificada',
        'El cliente modificó datos de una carga con viaje asignado.'
      );
    end if;

    return jsonb_build_object(
      'outcome', 'applied', 'stage', v_stage, 'major', v_major, 'diff', v_diff
    );
  end if;

  insert into public.load_change_requests
    (load_id, company_id, requested_by, stage, has_trip, changes, previous)
  values
    (v_load.id, v_load.company_id, v_uid, v_stage, v_has_trip, v_effective, v_previous)
  returning id into v_request_id;

  perform public.log_load_activity(
    v_load.company_id, v_uid, 'load_change_requested', v_load.id,
    jsonb_build_object('request_id', v_request_id, 'stage', v_stage, 'diff', v_diff)
  );

  return jsonb_build_object(
    'outcome', 'review_requested', 'request_id', v_request_id,
    'stage', v_stage, 'major', true, 'diff', v_diff
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: cancel_load_change_request (client withdraws its pending request)
-- ---------------------------------------------------------------------------

create or replace function public.cancel_load_change_request(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.load_change_requests%rowtype;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  select * into v_req from public.load_change_requests where id = p_request_id for update;
  if not found then
    raise exception 'change_request_not_found' using errcode = 'P0002';
  end if;

  if not public.has_client_permission(v_req.company_id, 'publish_loads') then
    raise exception 'missing_permission' using errcode = '42501';
  end if;

  if v_req.status <> 'pending' then
    raise exception 'change_request_not_pending' using errcode = 'P0001';
  end if;

  update public.load_change_requests
  set status = 'cancelled'
  where id = v_req.id;

  perform public.log_load_activity(
    v_req.company_id, v_uid, 'load_change_cancelled', v_req.load_id,
    jsonb_build_object('request_id', v_req.id)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: review_load_change_request (Logística / Admin approve or reject)
-- ---------------------------------------------------------------------------

create or replace function public.review_load_change_request(
  p_request_id uuid,
  p_approve boolean,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.load_change_requests%rowtype;
  v_load public.loads%rowtype;
  v_has_trip boolean;
  v_stage text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if not public.load_change_is_reviewer() then
    raise exception 'missing_permission' using errcode = '42501';
  end if;

  if p_approve is null then
    raise exception 'invalid_changes' using errcode = 'P0001';
  end if;

  select * into v_req from public.load_change_requests where id = p_request_id for update;
  if not found then
    raise exception 'change_request_not_found' using errcode = 'P0002';
  end if;

  if v_req.status <> 'pending' then
    raise exception 'change_request_not_pending' using errcode = 'P0001';
  end if;

  select * into v_load from public.loads where id = v_req.load_id for update;
  if not found then
    raise exception 'load_not_found' using errcode = 'P0002';
  end if;

  if p_approve then
    select exists (
      select 1 from public.trips t
      where t.load_id = v_load.id and t.status::text <> 'cancelled'
    ) into v_has_trip;

    v_stage := public.load_amendment_stage(v_load.status::text, v_has_trip);
    if v_stage = 'locked' then
      raise exception 'load_not_editable' using errcode = 'P0001';
    end if;

    perform public.apply_load_changes(v_load.id, v_req.changes);
  end if;

  update public.load_change_requests
  set status = case when p_approve then 'approved' else 'rejected' end,
      review_note = nullif(btrim(coalesce(p_note, '')), ''),
      reviewed_by = v_uid,
      reviewed_at = now()
  where id = v_req.id;

  perform public.log_load_activity(
    v_req.company_id, v_uid,
    case when p_approve then 'load_change_approved' else 'load_change_rejected' end,
    v_req.load_id,
    jsonb_build_object('request_id', v_req.id, 'note', nullif(btrim(coalesce(p_note, '')), ''))
  );

  if v_req.has_trip or v_req.stage = 'assigned' then
    perform public.notify_load_parties(
      v_req.load_id, v_req.company_id,
      case when p_approve then 'Cambio de carga autorizado' else 'Cambio de carga rechazado' end,
      case when p_approve
        then 'Logística autorizó una modificación en una carga con viaje asignado.'
        else 'Logística rechazó una modificación solicitada por el cliente.'
      end
    );
  else
    -- Still tell the client company about the decision.
    perform public.notify_load_parties(
      v_req.load_id, v_req.company_id,
      case when p_approve then 'Cambio de carga aprobado' else 'Cambio de carga rechazado' end,
      case when p_approve
        then 'Logística aprobó tu solicitud de cambio.'
        else 'Logística rechazó tu solicitud de cambio.'
      end
    );
  end if;

  return jsonb_build_object(
    'request_id', v_req.id,
    'status', case when p_approve then 'approved' else 'rejected' end
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on function public.update_client_load(uuid, jsonb) from public, anon;
revoke all on function public.cancel_load_change_request(uuid) from public, anon;
revoke all on function public.review_load_change_request(uuid, boolean, text) from public, anon;
revoke all on function public.load_change_is_reviewer() from public, anon;

grant execute on function public.update_client_load(uuid, jsonb) to authenticated;
grant execute on function public.cancel_load_change_request(uuid) to authenticated;
grant execute on function public.review_load_change_request(uuid, boolean, text) to authenticated;
grant execute on function public.load_change_is_reviewer() to authenticated;