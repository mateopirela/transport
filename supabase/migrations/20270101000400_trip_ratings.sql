-- Trip ratings: a client rates the carrier once, only after the trip is completed.
-- Writes go through rate_trip(); the carrier average is only exposed to
-- Logistics and platform admins.
--
-- Assumes: public.trips(id, load_id, carrier_id, status), public.loads(id, company_id),
-- public.profiles(id, role) and public.has_client_permission(company uuid, permission text)
-- from 20270101000100_client_permission_enforcement.sql.

create table public.trip_ratings (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null unique references public.trips (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  carrier_id uuid not null,
  stars smallint not null check (stars between 1 and 5),
  comment text check (comment is null or char_length(comment) <= 500),
  rated_by uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);

create index trip_ratings_carrier_id_idx on public.trip_ratings (carrier_id);
create index trip_ratings_company_id_idx on public.trip_ratings (company_id);

alter table public.trip_ratings enable row level security;

-- Helper: Logistics or platform admin (the only roles that may see carrier averages).
create or replace function public.can_view_carrier_ratings()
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
      and p.role in ('logistics', 'admin')
  );
$$;

revoke all on function public.can_view_carrier_ratings() from public;
grant execute on function public.can_view_carrier_ratings() to authenticated;

-- Read: client members with review_trips on their own company, plus Logistics/Admin.
-- Carriers never read ratings. No insert/update/delete policies: writes only via RPC.
create policy trip_ratings_select_client
  on public.trip_ratings
  for select
  to authenticated
  using (public.has_client_permission(company_id, 'review_trips'));

create policy trip_ratings_select_staff
  on public.trip_ratings
  for select
  to authenticated
  using (public.can_view_carrier_ratings());

revoke insert, update, delete, truncate on public.trip_ratings from anon, authenticated;
grant select on public.trip_ratings to authenticated;

-- RPC: rate a completed trip. One rating per trip.
create or replace function public.rate_trip(
  p_trip_id uuid,
  p_stars integer,
  p_comment text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_status text;
  v_company uuid;
  v_carrier uuid;
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if p_stars is null or p_stars < 1 or p_stars > 5 then
    raise exception 'invalid_stars' using errcode = '22023';
  end if;

  if v_comment is not null and char_length(v_comment) > 500 then
    raise exception 'comment_too_long' using errcode = '22023';
  end if;

  select t.status::text, l.company_id, t.carrier_id
    into v_status, v_company, v_carrier
  from public.trips t
  join public.loads l on l.id = t.load_id
  where t.id = p_trip_id;

  if not found then
    raise exception 'trip_not_found' using errcode = 'P0002';
  end if;

  if not public.has_client_permission(v_company, 'review_trips') then
    raise exception 'permission_denied' using errcode = '42501';
  end if;

  if v_status <> 'completed' then
    raise exception 'trip_not_completed' using errcode = '55000';
  end if;

  begin
    insert into public.trip_ratings (trip_id, company_id, carrier_id, stars, comment, rated_by)
    values (p_trip_id, v_company, v_carrier, p_stars::smallint, v_comment, v_uid)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'already_rated' using errcode = '23505';
  end;

  return v_id;
end;
$$;

revoke all on function public.rate_trip(uuid, integer, text) from public;
grant execute on function public.rate_trip(uuid, integer, text) to authenticated;

-- RPC: carrier average, visible only to Logistics and platform admins.
create or replace function public.get_carrier_rating_summary(p_carrier_id uuid)
returns table (average_stars numeric, ratings_count bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.can_view_carrier_ratings() then
    raise exception 'permission_denied' using errcode = '42501';
  end if;

  return query
  select round(avg(r.stars)::numeric, 2), count(*)::bigint
  from public.trip_ratings r
  where r.carrier_id = p_carrier_id;
end;
$$;

revoke all on function public.get_carrier_rating_summary(uuid) from public;
grant execute on function public.get_carrier_rating_summary(uuid) to authenticated;