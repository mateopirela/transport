-- Z1 · The publishing pause sets itself on a badly rated carrier (N-D21-E1 to
-- N-D21-E5 of docs/decisiones.md; amends N7, 20270109000000_ratings.sql).
--
--   * When a client rates a carrier, the average of its clients is compared
--     with a minimum: below it, and with enough ratings, new loads stop reaching
--     the carrier. It is the pause of N7, so what it stops and what it leaves
--     alone (its trips and the negotiations it has) is the same.
--   * The two numbers are the principal's (carrier_hold_policy, 3.0 stars and 5
--     ratings to start). Changing them stops or resumes nobody: they count from
--     the next rating of each carrier.
--   * Only Logística resumes a carrier, by hand. From then on only the ratings
--     given after it count, so the ones already forgiven do not stop it again.
--   * The pause keeps the numbers it was set with, and whoever may resume it
--     (directory.verify) is told. The carrier is not, as in N7.
--
-- Revert: drop the trigger, hold_badly_rated_carrier, the two RPCs and the
-- table, and restore logistics_carrier_holds and audit_admin_action. The pauses it set keep working;
-- lift them first if they should not.

create function pg_temp.patch_rating_hold(p_function regprocedure, p_from text, p_to text)
returns void
language plpgsql
as $$
declare
  v_def text := pg_get_functiondef(p_function);
  v_times integer := (length(v_def) - length(replace(v_def, p_from, ''))) / length(p_from);
begin
  if v_times <> 1 then
    raise exception '% has % times "%", expected 1', p_function, v_times, p_from;
  end if;
  execute replace(v_def, p_from, p_to);
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. The two numbers (one row)
-- ---------------------------------------------------------------------------
create table public.carrier_hold_policy (
  singleton boolean primary key default true constraint carrier_hold_policy_singleton check (singleton),
  -- An average below it stops the carrier. 1.0 stops nobody: no rating is lower.
  min_average numeric(2, 1) not null default 3.0
    constraint carrier_hold_policy_average check (min_average between 1 and 5),
  min_ratings integer not null default 5
    constraint carrier_hold_policy_ratings check (min_ratings between 1 and 100),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

comment on table public.carrier_hold_policy is
  'When a badly rated carrier stops getting new loads (Z1): below min_average with min_ratings or more. '
  'Read through logistics_hold_policy; written only by set_logistics_hold_policy.';

insert into public.carrier_hold_policy (singleton) values (true);

revoke all on table public.carrier_hold_policy from public, anon, authenticated;
alter table public.carrier_hold_policy enable row level security;

-- Who reads the pauses of a carrier reads the rule behind them.
create function public.logistics_hold_policy()
returns table (min_average numeric, min_ratings integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not (public.logistics_manages_holds() or public.has_logistics_permission('directory.view')) then
    raise exception 'only Logística reads when a carrier is paused' using errcode = '42501';
  end if;
  return query select p.min_average, p.min_ratings from public.carrier_hold_policy p where p.singleton;
end;
$$;

create function public.set_logistics_hold_policy(p_min_average numeric, p_min_ratings integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_old public.carrier_hold_policy;
begin
  if v_uid is null or not public.is_logistics() then
    raise exception 'only the principal of Logística sets when a carrier is paused' using errcode = '42501';
  end if;
  if p_min_average is null or p_min_average not between 1 and 5 or p_min_average <> round(p_min_average, 1) then
    raise exception 'the minimum average is out of range' using errcode = '22023';
  end if;
  if p_min_ratings is null or p_min_ratings not between 1 and 100 then
    raise exception 'the number of ratings is out of range' using errcode = '22023';
  end if;

  select * into v_old from public.carrier_hold_policy p where p.singleton for update;
  -- The same values are not a change: nothing to write or to audit.
  if v_old.min_average = p_min_average and v_old.min_ratings = p_min_ratings then
    return;
  end if;
  update public.carrier_hold_policy
  set min_average = p_min_average, min_ratings = p_min_ratings, updated_by = v_uid, updated_at = now()
  where singleton;

  insert into public.audit_log (actor_id, action, table_name, record_id, old_data, new_data)
  values (v_uid, 'update', 'carrier_hold_policy', null,
          jsonb_build_object('min_average', v_old.min_average, 'min_ratings', v_old.min_ratings),
          jsonb_build_object('min_average', p_min_average, 'min_ratings', p_min_ratings));
end;
$$;

revoke all on function public.logistics_hold_policy(), public.set_logistics_hold_policy(numeric, integer) from public, anon;
grant execute on function public.logistics_hold_policy(), public.set_logistics_hold_policy(numeric, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. A pause set by the ratings keeps the numbers it was set with
-- ---------------------------------------------------------------------------
alter table public.carrier_publishing_holds
  alter column reason drop not null,
  add column rating_average numeric(2, 1),
  add column rating_count integer,
  add column rating_min_average numeric(2, 1),
  add constraint carrier_publishing_holds_why check (
    -- By hand: a reason. By the ratings: the numbers, and nobody set it.
    (reason is not null and num_nonnulls(rating_average, rating_count, rating_min_average) = 0)
    or (reason is null and created_by is null and num_nonnulls(rating_average, rating_count, rating_min_average) = 3)
  );

comment on table public.carrier_publishing_holds is
  'The times a carrier stopped getting new loads (N7): by hand, with a reason, or by its ratings, with their numbers (Z1). '
  'In force while lifted_at is null. Written by logistics_hold_carrier, logistics_release_carrier and the trigger of '
  'trip_ratings; read by logistics_carrier_holds.';

-- The admin reads the audit log but no rating (137_ratings): resuming a carrier is
-- recorded without the numbers its ratings had.
select pg_temp.patch_rating_hold(
  'public.audit_admin_action()',
  'then to_jsonb(old) end;',
  'then to_jsonb(old) - array[''rating_average'', ''rating_count'', ''rating_min_average''] end;');
select pg_temp.patch_rating_hold(
  'public.audit_admin_action()',
  'then to_jsonb(new) end;',
  'then to_jsonb(new) - array[''rating_average'', ''rating_count'', ''rating_min_average''] end;');

-- The pauses of one carrier, as in N7, plus the numbers of the automatic ones.
drop function public.logistics_carrier_holds(uuid);
create function public.logistics_carrier_holds(p_company_id uuid)
returns table (
  id uuid, reason text, created_at timestamptz, created_by_name text,
  lift_reason text, lifted_at timestamptz, lifted_by_name text,
  rating_average numeric, rating_count integer, rating_min_average numeric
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
  select h.id, h.reason, h.created_at, a.full_name, h.lift_reason, h.lifted_at, b.full_name,
         h.rating_average, h.rating_count, h.rating_min_average
  from public.carrier_publishing_holds h
  left join public.profiles a on a.id = h.created_by
  left join public.profiles b on b.id = h.lifted_by
  where h.company_id = p_company_id
  order by h.lifted_at is not null, h.created_at desc, h.id
  limit 20;
end;
$$;

revoke all on function public.logistics_carrier_holds(uuid) from public, anon;
grant execute on function public.logistics_carrier_holds(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. The rule, on each rating of a client
-- ---------------------------------------------------------------------------
create function public.hold_badly_rated_carrier()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_policy public.carrier_hold_policy;
  v_since timestamptz;
  v_average numeric;
  v_ratings integer;
begin
  if tg_table_name is distinct from 'trip_ratings' or tg_op is distinct from 'INSERT' then
    raise exception 'hold_badly_rated_carrier runs only after a rating' using errcode = '42501';
  end if;
  -- Two clients at once take turns: the second one counts the rating of the
  -- first (each statement of a volatile function has its own snapshot).
  perform pg_advisory_xact_lock(
    hashtextextended('public.carrier_publishing_holds:' || new.carrier_company_id::text, 0)
  );
  select * into v_policy from public.carrier_hold_policy p where p.singleton;
  -- What Logística already forgave does not count again.
  select max(h.lifted_at) into v_since
  from public.carrier_publishing_holds h where h.company_id = new.carrier_company_id;
  -- To one decimal, as every screen shows it.
  select round(avg(r.stars), 1), count(*)::integer into v_average, v_ratings
  from public.trip_ratings r
  where r.subject = 'carrier' and r.carrier_company_id = new.carrier_company_id
    and (v_since is null or r.created_at > v_since);
  if v_ratings < v_policy.min_ratings or v_average >= v_policy.min_average then
    return null;
  end if;

  insert into public.carrier_publishing_holds (company_id, rating_average, rating_count, rating_min_average)
  values (new.carrier_company_id, v_average, v_ratings, v_policy.min_average)
  on conflict (company_id) where lifted_at is null do nothing;
  -- Already stopped: nothing new to tell.
  if not found then
    return null;
  end if;

  insert into public.notifications (user_id, type, data)
  select r.user_id, 'carrier_held_by_rating', jsonb_build_object(
    'companyId', c.id, 'companyName', c.legal_name, 'average', v_average, 'ratings', v_ratings,
    -- Who leaves Logística loses the notice too (admin_set_logistics).
    'logistics', true
  )
  from public.companies c
  cross join public.logistics_recipients('directory.verify') as r(user_id)
  where c.id = new.carrier_company_id;
  return null;
end;
$$;

revoke all on function public.hold_badly_rated_carrier() from public, anon, authenticated, service_role;

create trigger trip_ratings_hold_carrier
after insert on public.trip_ratings
for each row
when (new.subject = 'carrier')
execute function public.hold_badly_rated_carrier();

-- ---------------------------------------------------------------------------
-- 4. The notice opens with directory.verify, who can resume the carrier (L13)
-- ---------------------------------------------------------------------------
select pg_temp.patch_rating_hold(
  'public.logistics_notice_perm(public.notification_type)',
  'when ''verification_pending'' then ''directory.verify''',
  'when ''verification_pending'' then ''directory.verify''
    when ''carrier_held_by_rating'' then ''directory.verify''');
