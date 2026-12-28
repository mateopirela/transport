-- N7 · Ratings at the end of a trip and the publishing pause (N-D7, docs/plan-ola-n.md).
--
-- 1 to 5 stars with an optional comment, one per rater and trip, once the unit
-- finished unloading (`delivered` or `closed`), by who took part in the trip:
--   * carrier:      the client company (an account with trips.manage) rates the
--                   carrier company. One per trip: the rater is the company.
--   * coordinator:  the Gerente rates a coordinator who ran the trip.
--   * operator:     a coordinator who ran the trip rates its operator. A trip
--                   nobody coordinated is rated by the Gerente instead.
--   Nobody rates themself (the hombre-camión who drives their own unit).
--
-- Who reads what (JP, 2026-12-22), enforced here and not by the screens:
--   * carrier:      every client reads the stars and how many (an RPC, no
--                   rows); Logística reads the rows, with their comments; the
--                   client company reads back its own.
--   * coordinator:  the Gerente of the company, and that coordinator.
--   * operator:     the Gerente, the coordinators of the operator's business
--                   unit, and that operator.
--   The admin of the platform reads none of them, and Logística none of the
--   internal ones. The audit log does not copy them, since the admin reads it.
--
-- The pause: Logística stops new loads from reaching a carrier, with a reason,
-- and lifts it when it wants. It is not the verification status of the company
-- (`suspended`): that one also blocks assigning and moving the trips it has.

create type public.rating_subject as enum ('carrier', 'coordinator', 'operator');
comment on type public.rating_subject is 'Who a trip rating is about (N7). Mirrors RATING_SUBJECTS in @transport/shared.';

-- ---------------------------------------------------------------------------
-- 1. Ratings
-- ---------------------------------------------------------------------------
create table public.trip_ratings (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  subject public.rating_subject not null,
  stars smallint not null,
  comment text,
  rater_id uuid references public.profiles (id) on delete set null,
  -- The parties of the trip, copied so the policy reads no other table.
  shipper_company_id uuid not null references public.companies (id) on delete cascade,
  carrier_company_id uuid not null references public.companies (id) on delete cascade,
  coordinator_id uuid references public.profiles (id) on delete cascade,
  operator_id uuid references public.operators (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint trip_ratings_stars check (stars between 1 and 5),
  constraint trip_ratings_comment check (comment = btrim(comment) and char_length(comment) between 1 and 500),
  constraint trip_ratings_subject check (
    (subject = 'coordinator') = (coordinator_id is not null) and (subject = 'operator') = (operator_id is not null)
  ),
  constraint trip_ratings_not_oneself check (coordinator_id is distinct from rater_id or rater_id is null)
);

comment on table public.trip_ratings is
  'Ratings at the end of a trip (N7). Immutable: written once by rate_trip; read by RLS (see the header of the migration).';

create unique index trip_ratings_one_per_client on public.trip_ratings (trip_id) where subject = 'carrier';
create unique index trip_ratings_one_per_rater on public.trip_ratings (trip_id, subject, rater_id) where subject <> 'carrier';
create index trip_ratings_trip_idx on public.trip_ratings (trip_id);
create index trip_ratings_rater_idx on public.trip_ratings (rater_id);
create index trip_ratings_shipper_idx on public.trip_ratings (shipper_company_id);
create index trip_ratings_carrier_idx on public.trip_ratings (carrier_company_id, subject, created_at desc);
create index trip_ratings_coordinator_idx on public.trip_ratings (coordinator_id, created_at desc);
create index trip_ratings_operator_idx on public.trip_ratings (operator_id, created_at desc);

-- The operators of the business units the caller coordinates today.
create function public.coordinates_operator(p_operator_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.auth_role() = 'coordinator' and exists (
    select 1 from public.operators o
    where o.id = p_operator_id and o.business_unit_id = any (public.auth_business_unit_ids())
  );
$$;

revoke all on function public.coordinates_operator(uuid) from public, anon;
grant execute on function public.coordinates_operator(uuid) to authenticated;

revoke all on table public.trip_ratings from public, anon, authenticated;
grant select on table public.trip_ratings to authenticated;
alter table public.trip_ratings enable row level security;

create policy trip_ratings_select
on public.trip_ratings
for select
to authenticated
using (
  case subject
    when 'carrier' then
      shipper_company_id = (select public.auth_client_company_id('trips.view'))
      or (select public.is_logistics())
      or (select public.has_logistics_permission('directory.view'))
    when 'coordinator' then
      carrier_company_id = (select public.auth_fleet_company_id())
      or (coordinator_id = (select auth.uid()) and carrier_company_id = (select public.auth_carrier_company_id()))
    when 'operator' then
      carrier_company_id = (select public.auth_fleet_company_id())
      or operator_id = (select public.auth_operator_id())
      or public.coordinates_operator(operator_id)
  end
);

-- The coordinators who ran a trip: those who assigned it or recorded one of
-- its events, or who made or answered any offer of its negotiation (the one
-- accepted may be a counteroffer). When none did (the Gerente did it all),
-- those who already had its business unit when it ended. Nobody when one who
-- acted for the carrier is no longer in its staff: they may have run it, and
-- nobody else takes their place.
create function public.trip_coordinator_ids(p_trip_id uuid)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  with t as (
    select tr.id, n.id as negotiation_id, tr.carrier_company_id, tr.business_unit_id,
           coalesce(tr.delivered_at, tr.closed_at, now()) as ended_at
    from public.trips tr
    left join public.offers a on a.id = tr.offer_id
    left join public.negotiations n on n.id = a.negotiation_id
    where tr.id = p_trip_id
  ),
  staff as (
    select p.id, p.role from public.profiles p join t on p.company_id = t.carrier_company_id
    where p.role in ('manager', 'coordinator')
  ),
  -- Who acted for the carrier; null when their account no longer exists.
  actors as (
    select e.actor_id as id from public.trip_events e join t on e.trip_id = t.id
    where e.actor_role in ('manager', 'coordinator')
    union
    select w.id
    from public.offers o
    join t on o.negotiation_id = t.negotiation_id
    cross join lateral (
      select case when o.side = 'carrier' then o.created_by else o.responded_by end as id
    ) w
    left join public.profiles p on p.id = w.id
    where (o.side = 'carrier' or o.status in ('accepted', 'countered'))
      -- Logística and the admin also answer offers: they are not the carrier's.
      and (p.id is null or p.role in ('manager', 'coordinator'))
  ),
  acted as (
    select s.id from staff s join actors x on x.id = s.id where s.role = 'coordinator'
  )
  select a.id from acted a
  union
  select s.id from staff s
  join public.business_unit_coordinators bc on bc.profile_id = s.id
  join t on t.business_unit_id = bc.business_unit_id and bc.created_at <= t.ended_at
  where s.role = 'coordinator'
    and not exists (select 1 from acted)
    and not exists (select 1 from actors x where not exists (select 1 from staff m where m.id = x.id));
$$;

revoke all on function public.trip_coordinator_ids(uuid) from public, anon, authenticated, service_role;

-- What the caller rates in a trip, or already rated. No row while the trip is
-- not finished, nor for whoever has nothing to rate in it. rate_trip accepts
-- exactly the rows with can_rate.
create function public.trip_rating_options(p_trip_id uuid)
returns table (
  subject public.rating_subject,
  subject_id uuid,
  subject_name text,
  can_rate boolean,
  stars smallint,
  comment text,
  rated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := (select auth.uid());
  v_trip public.trips;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select * into v_trip from public.trips t where t.id = p_trip_id and t.status in ('delivered', 'closed');
  if not found then
    return;
  end if;

  -- The client company, once for all its accounts.
  if v_trip.shipper_company_id = public.auth_client_company_id('trips.view') then
    return query
    select 'carrier'::public.rating_subject, c.id, c.legal_name,
           r.id is null and public.auth_client_company_id('trips.manage') is not null,
           r.stars, r.comment, r.created_at
    from public.companies c
    left join public.trip_ratings r on r.trip_id = v_trip.id and r.subject = 'carrier'
    where c.id = v_trip.carrier_company_id;
    return;
  end if;

  if v_trip.carrier_company_id is distinct from public.auth_carrier_company_id() then
    return;
  end if;

  -- The Gerente: one of the coordinators who ran it; the one already rated alone.
  if public.auth_fleet_company_id() is not null then
    return query
    select 'coordinator'::public.rating_subject, p.id, p.full_name, r.id is null, r.stars, r.comment, r.created_at
    from public.profiles p
    left join public.trip_ratings r on r.trip_id = v_trip.id and r.subject = 'coordinator' and r.rater_id = v_uid
    where case when r.id is null then p.id in (select public.trip_coordinator_ids(v_trip.id)) else p.id = r.coordinator_id end
    order by p.full_name, p.id;
  end if;

  -- The operator: by a coordinator who ran the trip, or by the Gerente when nobody did.
  return query
  select 'operator'::public.rating_subject, o.id, o.full_name, r.id is null, r.stars, r.comment, r.created_at
  from public.operators o
  left join public.trip_ratings r on r.trip_id = v_trip.id and r.subject = 'operator' and r.rater_id = v_uid
  where o.id = v_trip.operator_id
    and o.profile_id is distinct from v_uid
    and (
      r.id is not null
      or v_uid in (select public.trip_coordinator_ids(v_trip.id))
      or (public.auth_fleet_company_id() is not null
          and not exists (select 1 from public.trip_coordinator_ids(v_trip.id)))
    );
end;
$$;

comment on function public.trip_rating_options(uuid) is
  'What the caller may rate in a finished trip, or already rated (N7): the client company, the Gerente and the coordinators who ran it.';

revoke all on function public.trip_rating_options(uuid) from public, anon;
grant execute on function public.trip_rating_options(uuid) to authenticated;

create function public.rate_trip(
  p_trip_id uuid,
  p_subject public.rating_subject,
  p_subject_id uuid,
  p_stars integer,
  p_comment text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_comment text := nullif(btrim(p_comment), '');
  v_option record;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_stars is null or p_stars not between 1 and 5 then
    raise exception 'stars must be between 1 and 5' using errcode = '22023';
  end if;
  if char_length(v_comment) > 500 then
    raise exception 'comment is too long' using errcode = '22023';
  end if;

  select o.can_rate, o.rated_at into v_option
  from public.trip_rating_options(p_trip_id) o
  where o.subject = p_subject and o.subject_id = p_subject_id;
  if not found then
    -- Only who can see the trip is told that it is too early.
    if public.can_see_trip(p_trip_id) and exists (
      select 1 from public.trips t where t.id = p_trip_id and t.status not in ('delivered', 'closed')
    ) then
      raise exception 'the trip is not finished' using errcode = '55000', detail = 'rating_trip_not_finished';
    end if;
    raise exception 'nothing to rate here' using errcode = '42501';
  end if;
  if v_option.rated_at is not null then
    raise exception 'already rated' using errcode = '23505', detail = 'rating_already_given';
  end if;
  if not v_option.can_rate then
    raise exception 'not allowed to rate' using errcode = '42501';
  end if;

  insert into public.trip_ratings (
    trip_id, subject, stars, comment, rater_id, shipper_company_id, carrier_company_id, coordinator_id, operator_id
  )
  select t.id, p_subject, p_stars, v_comment, v_uid, t.shipper_company_id, t.carrier_company_id,
         case when p_subject = 'coordinator' then p_subject_id end,
         case when p_subject = 'operator' then p_subject_id end
  from public.trips t where t.id = p_trip_id
  returning id into v_id;
  return v_id;
exception
  -- Two at once: the second one gets the same answer as a later one.
  when unique_violation then
    raise exception 'already rated' using errcode = '23505', detail = 'rating_already_given';
end;
$$;

comment on function public.rate_trip(uuid, public.rating_subject, uuid, integer, text) is
  'Rates the carrier, a coordinator or the operator of a finished trip, once (N7). Accepts what trip_rating_options offers the caller.';

revoke all on function public.rate_trip(uuid, public.rating_subject, uuid, integer, text) from public, anon;
grant execute on function public.rate_trip(uuid, public.rating_subject, uuid, integer, text) to authenticated;

-- The stars of carriers: every active account of an approved client, and Logística. No
-- comments, trips or raters. A carrier without ratings has no row.
create function public.carrier_rating_summaries(p_company_ids uuid[])
returns table (company_id uuid, average numeric, ratings integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  -- A client nobody reviewed yet is anyone: a carrier could register one to read its own stars.
  if (public.auth_shipper_company_id() is null or not public.is_company_approved())
     and not public.is_logistics()
     and not public.has_logistics_permission('loads.view')
     and not public.has_logistics_permission('directory.view')
     and not public.has_logistics_permission('directory.verify') then
    raise exception 'only clients and Logística read the stars of a carrier' using errcode = '42501';
  end if;
  if cardinality(p_company_ids) > 200 then
    raise exception 'too many companies' using errcode = '22023';
  end if;
  return query
  select r.carrier_company_id, round(avg(r.stars), 1), count(*)::integer
  from public.trip_ratings r
  where r.subject = 'carrier' and r.carrier_company_id = any (p_company_ids)
  group by r.carrier_company_id;
end;
$$;

revoke all on function public.carrier_rating_summaries(uuid[]) from public, anon;
grant execute on function public.carrier_rating_summaries(uuid[]) to authenticated;

-- The people whose internal ratings the caller reads, with their average: the
-- Gerente, everyone in the company; a coordinator, themself and the operators
-- of their business units; an operator, themself. Null without ratings.
create function public.staff_rating_summaries()
returns table (subject public.rating_subject, subject_id uuid, subject_name text, average numeric, ratings integer)
language sql
stable
security definer
set search_path = ''
as $$
  select 'coordinator'::public.rating_subject, p.id, p.full_name, round(avg(r.stars), 1), count(r.id)::integer
  from public.profiles p
  left join public.trip_ratings r
    on r.subject = 'coordinator' and r.coordinator_id = p.id and r.carrier_company_id = p.company_id
  where p.role = 'coordinator'
    and p.company_id = public.auth_carrier_company_id()
    and (p.id = (select auth.uid()) or public.auth_fleet_company_id() is not null)
  group by p.id, p.full_name
  union all
  select 'operator'::public.rating_subject, o.id, o.full_name, round(avg(r.stars), 1), count(r.id)::integer
  from public.operators o
  left join public.trip_ratings r on r.subject = 'operator' and r.operator_id = o.id
  where o.archived_at is null
    and (
      o.company_id = public.auth_fleet_company_id()
      or o.id = public.auth_operator_id()
      or public.coordinates_operator(o.id)
    )
  group by o.id, o.full_name
  order by 1, 3, 2;
$$;

revoke all on function public.staff_rating_summaries() from public, anon;
grant execute on function public.staff_rating_summaries() to authenticated;

-- ---------------------------------------------------------------------------
-- 2. The publishing pause
-- ---------------------------------------------------------------------------
create table public.carrier_publishing_holds (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  reason text not null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  lift_reason text,
  lifted_by uuid references public.profiles (id) on delete set null,
  lifted_at timestamptz,
  constraint carrier_publishing_holds_reason check (reason = btrim(reason) and char_length(reason) between 3 and 500),
  constraint carrier_publishing_holds_lift_reason check (
    lift_reason is null or (lifted_at is not null and lift_reason = btrim(lift_reason) and char_length(lift_reason) between 1 and 500)
  )
);

comment on table public.carrier_publishing_holds is
  'The times Logística stopped publishing loads to a carrier (N7); in force while lifted_at is null. '
  'Written by logistics_hold_carrier and logistics_release_carrier; read by logistics_carrier_holds.';

create unique index carrier_publishing_holds_one_active on public.carrier_publishing_holds (company_id) where lifted_at is null;
create index carrier_publishing_holds_company_idx on public.carrier_publishing_holds (company_id, created_at desc);
create index carrier_publishing_holds_created_by_idx on public.carrier_publishing_holds (created_by);
create index carrier_publishing_holds_lifted_by_idx on public.carrier_publishing_holds (lifted_by);

-- No policy: only the RPCs below read it. A carrier is not told.
revoke all on table public.carrier_publishing_holds from public, anon, authenticated;
alter table public.carrier_publishing_holds enable row level security;

create trigger carrier_publishing_holds_audit_admin
after insert or update or delete on public.carrier_publishing_holds
for each row execute function public.audit_admin_action();

create function public.logistics_manages_holds()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_logistics() or public.has_logistics_permission('directory.verify');
$$;

revoke all on function public.logistics_manages_holds() from public, anon, authenticated, service_role;

create function public.logistics_hold_carrier(p_company_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if (select auth.uid()) is null or not public.logistics_manages_holds() then
    raise exception 'not allowed to stop publishing to a carrier' using errcode = '42501';
  end if;
  if char_length(v_reason) not between 3 and 500 then
    raise exception 'a reason is required' using errcode = '22023';
  end if;
  if not exists (select 1 from public.companies c where c.id = p_company_id and c.type = 'carrier' and c.archived_at is null) then
    raise exception 'carrier not found' using errcode = 'P0002';
  end if;
  insert into public.carrier_publishing_holds (company_id, reason, created_by)
  values (p_company_id, v_reason, (select auth.uid()))
  on conflict (company_id) where lifted_at is null do nothing;
  if not found then
    raise exception 'publishing is already stopped' using errcode = '55000', detail = 'carrier_already_held';
  end if;
end;
$$;

create function public.logistics_release_carrier(p_company_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := nullif(btrim(p_reason), '');
begin
  if (select auth.uid()) is null or not public.logistics_manages_holds() then
    raise exception 'not allowed to resume publishing to a carrier' using errcode = '42501';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'the reason is too long' using errcode = '22023';
  end if;
  update public.carrier_publishing_holds
  set lifted_at = now(), lifted_by = (select auth.uid()), lift_reason = v_reason
  where company_id = p_company_id and lifted_at is null;
  if not found then
    raise exception 'publishing is not stopped' using errcode = '55000', detail = 'carrier_not_held';
  end if;
end;
$$;

-- The pauses of one carrier, newest first, with who set and lifted them.
create function public.logistics_carrier_holds(p_company_id uuid)
returns table (
  id uuid, reason text, created_at timestamptz, created_by_name text,
  lift_reason text, lifted_at timestamptz, lifted_by_name text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not (public.logistics_manages_holds() or public.has_logistics_permission('directory.view')) then
    raise exception 'only Logística reads the pauses of a carrier' using errcode = '42501';
  end if;
  return query
  select h.id, h.reason, h.created_at, a.full_name, h.lift_reason, h.lifted_at, b.full_name
  from public.carrier_publishing_holds h
  left join public.profiles a on a.id = h.created_by
  left join public.profiles b on b.id = h.lifted_by
  where h.company_id = p_company_id
  order by h.lifted_at is not null, h.created_at desc, h.id
  limit 20;
end;
$$;

-- Which of these carriers are paused, for the lists of Logística.
create function public.logistics_held_carriers(p_company_ids uuid[])
returns setof uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (public.logistics_manages_holds() or public.has_logistics_permission('directory.view')
          or public.has_logistics_permission('loads.view')) then
    raise exception 'only Logística reads the pauses of a carrier' using errcode = '42501';
  end if;
  return query
  select h.company_id from public.carrier_publishing_holds h
  where h.lifted_at is null and h.company_id = any (p_company_ids);
end;
$$;

revoke all on function public.logistics_hold_carrier(uuid, text), public.logistics_release_carrier(uuid, text),
  public.logistics_carrier_holds(uuid), public.logistics_held_carriers(uuid[]) from public, anon;
grant execute on function public.logistics_hold_carrier(uuid, text), public.logistics_release_carrier(uuid, text),
  public.logistics_carrier_holds(uuid), public.logistics_held_carriers(uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Where a published load reaches a carrier
-- ---------------------------------------------------------------------------
-- Whether new loads reach a carrier. Asked wherever an open load is shown,
-- offered or notified; never about a negotiation it has or a trip.
create function public.carrier_receives_loads(p_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (
    select 1 from public.carrier_publishing_holds h where h.company_id = p_company_id and h.lifted_at is null
  );
$$;

revoke all on function public.carrier_receives_loads(uuid) from public, anon, authenticated, service_role;

-- The same about the caller's own carrier, for loads_select.
create function public.auth_receives_loads()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.carrier_receives_loads(public.auth_carrier_company_id());
$$;

revoke all on function public.auth_receives_loads() from public, anon;
grant execute on function public.auth_receives_loads() to authenticated;

-- loads_select (20261026020100_business_unit_policies.sql): the open loads are
-- hidden from a paused carrier; the ones it negotiates or carries are not.
drop policy loads_select on public.loads;
create policy loads_select
on public.loads
for select
to authenticated
using (
  shipper_company_id = (select public.auth_shipper_company_id())
  or (select public.is_admin())
  or (
    (select public.auth_carrier_company_id()) is not null
    and (
      (
        status in ('published', 'negotiating')
        and archived_at is null
        and (select public.is_company_approved())
        and (select public.auth_receives_loads())
      )
      or (
        (carrier_company_id is null or carrier_company_id = (select public.auth_carrier_company_id()))
        and exists (
          select 1 from public.negotiations n
          where n.load_id = loads.id
            and n.carrier_company_id = (select public.auth_carrier_company_id())
            and (
              n.carrier_company_id = (select public.auth_fleet_company_id())
              or n.business_unit_id = any ((select public.auth_business_unit_ids())::uuid[])
            )
        )
      )
      or (
        carrier_company_id = (select public.auth_carrier_company_id())
        and exists (
          select 1 from public.trips t
          where t.load_id = loads.id
            and t.business_unit_id = any ((select public.auth_business_unit_ids())::uuid[])
        )
      )
    )
  )
  or (
    (select public.auth_operator_id()) is not null
    and exists (
      select 1 from public.trips t
      where t.load_id = loads.id and t.operator_id = (select public.auth_operator_id())
    )
  )
);

-- The functions that show or offer an open load gain one condition each. As
-- in N8 (20270104000100_client_team.sql), the text is replaced in the body in
-- force, so nothing another block changed in them is lost, and the migration
-- stops if the text is not there exactly once.
create function pg_temp.patch_function_once(p_function regprocedure, p_from text, p_to text)
returns void
language plpgsql
as $$
declare
  v_def text := pg_get_functiondef(p_function);
  v_times integer := (length(v_def) - length(replace(v_def, p_from, ''))) / length(p_from);
begin
  if v_times <> 1 then
    raise exception '% has % times "%", expected once', p_function, v_times, p_from;
  end if;
  execute replace(v_def, p_from, p_to);
end;
$$;

-- Matching: match_candidates, trip_backhaul and every load_match notice start here.
select pg_temp.patch_function_once(
  'public.match_pairs(uuid,uuid,numeric,uuid)',
  'and not public.vehicle_pending_release(v.id)',
  'and not public.vehicle_pending_release(v.id)
      and public.carrier_receives_loads(c.id)'
);

-- The trucks Logística lists as available pass the same gate as matching.
select pg_temp.patch_function_once(
  'public.logistics_available_trucks(public.unit_type,text,integer,integer)',
  'and not public.vehicle_pending_release(v.id)',
  'and not public.vehicle_pending_release(v.id)
    and public.carrier_receives_loads(c.id)'
);

-- A paused carrier opens no new negotiation, with the answer of a load it
-- cannot see. It goes on with the ones it has.
select pg_temp.patch_function_once(
  'public.make_offer(uuid,bigint,text,uuid,uuid)',
  'l.status in (''published'', ''negotiating'')
        or exists (',
  '(l.status in (''published'', ''negotiating'') and public.carrier_receives_loads(v_carrier_id))
        or exists ('
);
-- Again under the lock of the load, for a pause that came while this waited.
select pg_temp.patch_function_once(
  'public.make_offer(uuid,bigint,text,uuid,uuid)',
  'if v_load.status not in (''published'', ''negotiating'') then',
  'if v_negotiation.id is null and not public.carrier_receives_loads(v_carrier_id) then
    raise exception ''load not found'' using errcode = ''42501'';
  end if;
  if v_load.status not in (''published'', ''negotiating'') then'
);

-- The internal links of a load do not go around the pause: neither a new one
-- nor one made before.
select pg_temp.patch_function_once(
  'public.create_share_link(public.share_link_kind,uuid,uuid,integer)',
  'l.status in (''published'', ''negotiating'')
             or exists (select 1 from public.negotiations n',
  '(l.status in (''published'', ''negotiating'') and public.carrier_receives_loads(v_company_id))
             or exists (select 1 from public.negotiations n'
);
select pg_temp.patch_function_once(
  'public.open_internal_share(text)',
  'and (l.carrier_company_id is null or l.carrier_company_id = v_link.company_id);',
  'and (l.carrier_company_id is null or l.carrier_company_id = v_link.company_id)
    and (
      l.status not in (''published'', ''negotiating'')
      or public.carrier_receives_loads(v_link.company_id)
      or exists (select 1 from public.negotiations n
                 where n.load_id = l.id and n.carrier_company_id = v_link.company_id)
    );'
);

-- The pause counts as Directorio in the activity of the employee who set it (L3).
select pg_temp.patch_function_once(
  'public.logistics_activity_category(text,jsonb,jsonb)',
  '(''companies'', ''directory_views'')',
  '(''companies'', ''directory_views'', ''carrier_publishing_holds'')'
);
