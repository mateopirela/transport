-- Trip closure: closing a trip is only possible through public.close_trip(),
-- which validates the delivered state, evidence, required documents and final costs.
--
-- Assumptions about objects created by earlier migrations:
--   public.trips(id, status)                      status = 'delivered' when delivered
--   public.trip_documents(trip_id, doc_type, status)   doc_type: insurance | service_order | carta_porte
--   public.trip_evidence(trip_id, kind)           kind: pickup | delivery
--   public.trip_costs(trip_id, ...)               final costs (20261101092000_margins_and_payments)
--   public.is_logistics_lead(), public.has_logistics_permission(text)
--                                                 (20261101090000_logistics_permissions)

create table public.trip_closures (
  trip_id uuid primary key references public.trips (id) on delete restrict,
  closed_by uuid not null references auth.users (id),
  closed_at timestamptz not null default now()
);

comment on table public.trip_closures is
  'One row per closed trip. Written only by public.close_trip().';

alter table public.trip_closures enable row level security;

-- Read-only for authorized logistics staff; no direct writes from clients.
create policy trip_closures_select on public.trip_closures
  for select to authenticated
  using (
    public.is_logistics_lead()
    or public.has_logistics_permission('close_trip')
  );

revoke all on public.trip_closures from anon, authenticated;
grant select on public.trip_closures to authenticated;

-- Returns the list of missing requirements for a trip (empty array = ready to close).
-- Internal helper: not executable by clients; close_trip and trip_closure_check call it.
create or replace function public.trip_closure_missing(p_trip_id uuid)
returns text[]
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_trip jsonb;
  v_missing text[] := '{}';
  v_doc text;
  v_kind text;
  v_required_docs text[] := array['insurance', 'service_order'];
begin
  select to_jsonb(t) into v_trip from public.trips t where t.id = p_trip_id;

  if v_trip is null then
    return array['trip_not_found'];
  end if;

  if v_trip ->> 'status' is distinct from 'delivered' then
    v_missing := v_missing || 'status_not_delivered';
  end if;

  -- Carta Porte only applies when the trip is flagged as requiring it.
  if coalesce(v_trip ->> 'requires_carta_porte', 'false') = 'true' then
    v_required_docs := v_required_docs || 'carta_porte';
  end if;

  foreach v_doc in array v_required_docs loop
    if not exists (
      select 1
      from public.trip_documents d
      where d.trip_id = p_trip_id
        and d.doc_type = v_doc
        and d.status in ('verified', 'approved')
    ) then
      v_missing := v_missing || ('document_' || v_doc);
    end if;
  end loop;

  foreach v_kind in array array['pickup', 'delivery'] loop
    if not exists (
      select 1
      from public.trip_evidence e
      where e.trip_id = p_trip_id
        and e.kind = v_kind
    ) then
      v_missing := v_missing || ('evidence_' || v_kind);
    end if;
  end loop;

  if not exists (select 1 from public.trip_costs c where c.trip_id = p_trip_id) then
    v_missing := v_missing || 'final_costs';
  end if;

  return v_missing;
end;
$$;

revoke all on function public.trip_closure_missing(uuid) from public, anon, authenticated;

-- Read-only checklist for the UI: returns {ready, closed, missing}.
create or replace function public.trip_closure_check(p_trip_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_missing text[];
begin
  if auth.uid() is null
     or not (public.is_logistics_lead() or public.has_logistics_permission('close_trip')) then
    raise exception 'not authorized to check trip closure' using errcode = '42501';
  end if;

  v_missing := public.trip_closure_missing(p_trip_id);

  return jsonb_build_object(
    'ready', coalesce(array_length(v_missing, 1), 0) = 0,
    'closed', exists (select 1 from public.trip_closures where trip_id = p_trip_id),
    'missing', to_jsonb(v_missing)
  );
end;
$$;

revoke all on function public.trip_closure_check(uuid) from public, anon;
grant execute on function public.trip_closure_check(uuid) to authenticated;

-- Closes a trip. Returns {closed, missing}; when anything is missing nothing is written.
create or replace function public.close_trip(p_trip_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_missing text[];
begin
  if auth.uid() is null
     or not (public.is_logistics_lead() or public.has_logistics_permission('close_trip')) then
    raise exception 'not authorized to close trips' using errcode = '42501';
  end if;

  -- Serialize concurrent closures of the same trip.
  perform 1 from public.trips where id = p_trip_id for update;
  if not found then
    raise exception 'trip not found' using errcode = 'P0002';
  end if;

  if exists (select 1 from public.trip_closures where trip_id = p_trip_id) then
    raise exception 'trip already closed' using errcode = '23505';
  end if;

  v_missing := public.trip_closure_missing(p_trip_id);

  if coalesce(array_length(v_missing, 1), 0) > 0 then
    return jsonb_build_object('closed', false, 'missing', to_jsonb(v_missing));
  end if;

  insert into public.trip_closures (trip_id, closed_by)
  values (p_trip_id, auth.uid());

  return jsonb_build_object('closed', true, 'missing', '[]'::jsonb);
end;
$$;

revoke all on function public.close_trip(uuid) from public, anon;
grant execute on function public.close_trip(uuid) to authenticated;