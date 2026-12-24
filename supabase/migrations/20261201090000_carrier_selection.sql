-- Item 6: carrier selection by logistics.
-- Adds load_carrier_offers (RLS, writes only through RPCs), recommend_carriers_for_load
-- and offer_load_to_carriers.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.carrier_offers_is_logistics()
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
      and p.role::text in ('logistics', 'logistics_admin', 'admin')
  );
$$;

create or replace function public.carrier_offers_user_company()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select p.company_id
  from public.profiles p
  where p.id = auth.uid();
$$;

revoke all on function public.carrier_offers_is_logistics() from public;
revoke all on function public.carrier_offers_user_company() from public;
grant execute on function public.carrier_offers_is_logistics() to authenticated;
grant execute on function public.carrier_offers_user_company() to authenticated;

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------

create table public.load_carrier_offers (
  id uuid primary key default gen_random_uuid(),
  load_id uuid not null references public.loads (id) on delete cascade,
  carrier_company_id uuid not null references public.companies (id) on delete cascade,
  offered_by uuid not null references auth.users (id),
  offered_at timestamptz not null default now(),
  status text not null default 'offered'
    check (status in ('offered', 'accepted', 'countered', 'declined', 'withdrawn', 'expired')),
  constraint load_carrier_offers_unique unique (load_id, carrier_company_id)
);

create index load_carrier_offers_load_idx on public.load_carrier_offers (load_id);
create index load_carrier_offers_carrier_idx
  on public.load_carrier_offers (carrier_company_id, status);

alter table public.load_carrier_offers enable row level security;

-- Direct writes are not allowed: every status change goes through an RPC.
revoke all on public.load_carrier_offers from anon, authenticated;
grant select on public.load_carrier_offers to authenticated;

create policy load_carrier_offers_select_logistics
  on public.load_carrier_offers
  for select
  to authenticated
  using (public.carrier_offers_is_logistics());

create policy load_carrier_offers_select_own_carrier
  on public.load_carrier_offers
  for select
  to authenticated
  using (carrier_company_id = public.carrier_offers_user_company());

-- ---------------------------------------------------------------------------
-- RPC: recommend_carriers_for_load
-- ---------------------------------------------------------------------------

create or replace function public.recommend_carriers_for_load(p_load_id uuid)
returns table (
  carrier_company_id uuid,
  carrier_name text,
  truck_id uuid,
  truck_type text,
  axles integer,
  capacity_kg numeric,
  distance_km numeric,
  score integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_load record;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if not public.carrier_offers_is_logistics() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select l.id,
         l.truck_type::text as truck_type,
         l.weight_kg::numeric as weight_kg,
         l.required_axles::integer as required_axles,
         l.origin_lat::double precision as origin_lat,
         l.origin_lng::double precision as origin_lng
    into v_load
  from public.loads l
  where l.id = p_load_id;

  if not found then
    raise exception 'load_not_found' using errcode = 'P0002';
  end if;

  return query
  with candidates as (
    select
      c.id as company_id,
      c.name::text as company_name,
      t.id as t_id,
      t.truck_type::text as t_type,
      t.axles::integer as t_axles,
      t.capacity_kg::numeric as t_capacity,
      case
        when v_load.origin_lat is null or v_load.origin_lng is null
          or t.current_lat is null or t.current_lng is null then null
        else (
          2 * 6371 * asin(sqrt(
            power(sin(radians(t.current_lat::double precision - v_load.origin_lat) / 2), 2)
            + cos(radians(v_load.origin_lat))
              * cos(radians(t.current_lat::double precision))
              * power(sin(radians(t.current_lng::double precision - v_load.origin_lng) / 2), 2)
          ))
        )::numeric
      end as dist_km
    from public.trucks t
    join public.companies c on c.id = t.company_id
    where c.type::text = 'carrier'
      and c.verification_status::text = 'verified'
      and t.status::text = 'available'
      and (v_load.truck_type is null or t.truck_type::text = v_load.truck_type)
      and (v_load.weight_kg is null or t.capacity_kg::numeric >= v_load.weight_kg)
      and (v_load.required_axles is null or t.axles::integer >= v_load.required_axles)
  ),
  scored as (
    select
      cd.*,
      (
        -- unit type (already filtered): fixed weight
        40
        -- axles: exact match scores higher than an oversized unit
        + case
            when v_load.required_axles is null then 15
            when cd.t_axles = v_load.required_axles then 15
            else 8
          end
        -- capacity: closer fit scores higher
        + case
            when v_load.weight_kg is null or v_load.weight_kg <= 0 then 10
            else round(20 * least(1, v_load.weight_kg / nullif(cd.t_capacity, 0)))::integer
          end
        -- distance to origin: 25 points decaying linearly to 0 at 300 km
        + case
            when cd.dist_km is null then 0
            else round(25 * greatest(0, 1 - cd.dist_km / 300))::integer
          end
      )::integer as total_score
    from candidates cd
  )
  select
    s.company_id,
    s.company_name,
    s.t_id,
    s.t_type,
    s.t_axles,
    s.t_capacity,
    round(s.dist_km, 1),
    s.total_score
  from scored s
  where s.dist_km is null or s.dist_km <= 500
  order by s.total_score desc, s.dist_km asc nulls last, s.company_name asc;
end;
$$;

revoke all on function public.recommend_carriers_for_load(uuid) from public;
grant execute on function public.recommend_carriers_for_load(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: offer_load_to_carriers
-- ---------------------------------------------------------------------------

create or replace function public.offer_load_to_carriers(
  p_load_id uuid,
  p_company_ids uuid[]
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ids uuid[];
  v_valid_count integer;
  v_inserted uuid[];
  v_count integer;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if not public.carrier_offers_is_logistics() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select coalesce(array_agg(distinct x), '{}')
    into v_ids
  from unnest(coalesce(p_company_ids, '{}')) as x
  where x is not null;

  if coalesce(array_length(v_ids, 1), 0) = 0 then
    raise exception 'no_carriers_selected' using errcode = '22023';
  end if;

  perform 1
  from public.loads l
  where l.id = p_load_id
    and l.status::text not in ('cancelled', 'canceled', 'delivered', 'completed', 'assigned');

  if not found then
    raise exception 'load_not_offerable' using errcode = 'P0002';
  end if;

  select count(*)
    into v_valid_count
  from public.companies c
  where c.id = any (v_ids)
    and c.type::text = 'carrier'
    and c.verification_status::text = 'verified';

  if v_valid_count <> array_length(v_ids, 1) then
    raise exception 'invalid_carrier' using errcode = '22023';
  end if;

  -- Idempotent: carriers that already have an offer are left untouched.
  with ins as (
    insert into public.load_carrier_offers (load_id, carrier_company_id, offered_by)
    select p_load_id, x, v_uid
    from unnest(v_ids) as x
    on conflict (load_id, carrier_company_id) do nothing
    returning carrier_company_id
  )
  select coalesce(array_agg(carrier_company_id), '{}')
    into v_inserted
  from ins;

  v_count := coalesce(array_length(v_inserted, 1), 0);

  if v_count > 0 then
    insert into public.notifications (user_id, type, payload)
    select p.id,
           'load_offered',
           jsonb_build_object(
             'load_id', p_load_id,
             'carrier_company_id', p.company_id
           )
    from public.profiles p
    where p.company_id = any (v_inserted);
  end if;

  return v_count;
end;
$$;

revoke all on function public.offer_load_to_carriers(uuid, uuid[]) from public;
grant execute on function public.offer_load_to_carriers(uuid, uuid[]) to authenticated;