-- Q3 · The Gerente reads what the clients say about their own company
-- (docs/decisiones.md, N-D23-E1; JP, 2026-12-23). Until now a carrier read
-- neither its stars nor the comments (20270109000000_ratings.sql).
--
--   * company_rating_summary(): the average and how many ratings, the same
--     figures the clients see (carrier_rating_summaries).
--   * company_ratings(limit, offset): the stars, the comment and the month of
--     each one. Never who wrote it, their company, the trip or the day: with the
--     day, the Gerente would know the trip. Within a month the order says
--     nothing either.
--   * Both answer the Gerente about their own company and take no company: a
--     coordinator, an operator, another carrier, a client, Logística and the
--     admin get 42501. The policy of trip_ratings does not change, so the rows
--     themselves stay closed to the whole carrier.
--
-- The comments already written stay private. The form promised their authors
-- that only their company and Logística would read them, so each rating records
-- whether its author was told that the Gerente reads it (shared_with_carrier),
-- and company_ratings returns only those. It is the form that says so, not a
-- date: a form opened before this change, or a web that is not deployed yet,
-- still shows the old promise and does not send it. The older ones count in the
-- average, as they already do for the clients.
--
-- Revert: drop the two reads. Keep the column: without it nobody would know
-- which comments may be shown.

alter table public.trip_ratings
  add column shared_with_carrier boolean not null default false,
  add constraint trip_ratings_shared_subject check (subject = 'carrier' or not shared_with_carrier);

comment on column public.trip_ratings.shared_with_carrier is
  'Whether the form told the client that the Gerente of the carrier reads this rating (Q3). False: only the average counts it for them.';

-- rate_trip gains p_shared_with_carrier; the rest is the one of
-- 20270109000000_ratings.sql. Dropped first: two versions of it would be
-- ambiguous for a call that leaves the new argument out.
drop function public.rate_trip(uuid, public.rating_subject, uuid, integer, text);

create function public.rate_trip(
  p_trip_id uuid,
  p_subject public.rating_subject,
  p_subject_id uuid,
  p_stars integer,
  p_comment text default null,
  p_shared_with_carrier boolean default false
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
    trip_id, subject, stars, comment, rater_id, shipper_company_id, carrier_company_id, coordinator_id, operator_id,
    shared_with_carrier
  )
  select t.id, p_subject, p_stars, v_comment, v_uid, t.shipper_company_id, t.carrier_company_id,
         case when p_subject = 'coordinator' then p_subject_id end,
         case when p_subject = 'operator' then p_subject_id end,
         p_subject = 'carrier' and coalesce(p_shared_with_carrier, false)
  from public.trips t where t.id = p_trip_id
  returning id into v_id;
  return v_id;
exception
  -- Two at once: the second one gets the same answer as a later one.
  when unique_violation then
    raise exception 'already rated' using errcode = '23505', detail = 'rating_already_given';
end;
$$;

comment on function public.rate_trip(uuid, public.rating_subject, uuid, integer, text, boolean) is
  'Rates the carrier, a coordinator or the operator of a finished trip, once (N7). Accepts what trip_rating_options offers the '
  'caller. p_shared_with_carrier: the form told the client that the Gerente of the carrier reads it (Q3).';

revoke all on function public.rate_trip(uuid, public.rating_subject, uuid, integer, text, boolean) from public, anon;
grant execute on function public.rate_trip(uuid, public.rating_subject, uuid, integer, text, boolean) to authenticated;

-- One row, also without ratings (the average is null then). `shared` is how
-- many of them company_ratings returns.
create function public.company_rating_summary()
returns table (average numeric, ratings integer, shared integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_company uuid := public.auth_fleet_company_id();
begin
  if v_company is null then
    raise exception 'only the Gerente reads the rating of the company' using errcode = '42501';
  end if;
  return query
  select round(avg(r.stars), 1), count(*)::integer, (count(*) filter (where r.shared_with_carrier))::integer
  from public.trip_ratings r
  where r.subject = 'carrier' and r.carrier_company_id = v_company;
end;
$$;

comment on function public.company_rating_summary() is
  'The clients'' average of the caller''s own carrier, for its Gerente only (Q3).';

revoke all on function public.company_rating_summary() from public, anon;
grant execute on function public.company_rating_summary() to authenticated;

create function public.company_ratings(p_limit integer default 20, p_offset integer default 0)
returns table (month date, stars smallint, comment text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_company uuid := public.auth_fleet_company_id();
begin
  if v_company is null then
    raise exception 'only the Gerente reads the ratings of the company' using errcode = '42501';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'p_limit must be between 1 and 100' using errcode = '22023';
  end if;
  if p_offset is null or p_offset < 0 then
    raise exception 'p_offset must be 0 or more' using errcode = '22023';
  end if;
  return query
  select m.month, r.stars, r.comment
  from public.trip_ratings r
  cross join lateral (
    select date_trunc('month', r.created_at at time zone 'America/Mexico_City')::date as month
  ) m
  where r.subject = 'carrier' and r.carrier_company_id = v_company and r.shared_with_carrier
  -- The id is random: it keeps the pages stable and tells nothing.
  order by m.month desc, r.id
  limit p_limit offset p_offset;
end;
$$;

comment on function public.company_ratings(integer, integer) is
  'What the clients said of the caller''s own carrier, for its Gerente only (Q3): stars, comment and month, without the author or the trip.';

revoke all on function public.company_ratings(integer, integer) from public, anon;
grant execute on function public.company_ratings(integer, integer) to authenticated;
