-- L7 (review): the dispatcher never delivers to an employee of Logística who is
-- no longer active. deactivate_logistics_employee leaves the role and the
-- queued alerts as they were, and the trip and incident alerts carry routes and
-- incident details, so claim_notifications closes them instead of sending.
-- Same body as 20261020020000, plus that step.

create or replace function public.claim_notifications(p_limit integer default 100, p_lease_seconds integer default 120)
returns table (
  id uuid,
  user_id uuid,
  type public.notification_type,
  data jsonb,
  created_at timestamptz,
  attempt integer,
  push_pending boolean,
  email_pending boolean,
  email text,
  role public.user_role,
  push_tokens text[]
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Explicit caller check on top of the grants: only the service role key
  -- (its JWT role claim) may run the dispatcher.
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'limit must be between 1 and 500' using errcode = '22023';
  end if;
  if p_lease_seconds is null or p_lease_seconds not between 10 and 3600 then
    raise exception 'lease must be between 10 and 3600 seconds' using errcode = '22023';
  end if;

  -- Close every stale row first, so they never take the place of fresh ones
  -- in the batch (the dispatcher stops at a short batch).
  update public.notifications n
  set dispatched_at = now(), dispatch_retry_at = null, dispatch_error = 'stale'
  where n.id in (
    select s.id from public.notifications s
    where s.dispatched_at is null and s.created_at < now() - interval '1 day'
      and (s.dispatch_retry_at is null or s.dispatch_retry_at <= now())
    for update skip locked
  );

  -- L7: whoever lost access after an alert was queued gets nothing: the alert
  -- is closed, never delivered. An employee of Logística who was deactivated,
  -- or who no longer holds `trips.view`, does not get the trip alerts (they
  -- carry routes and incident details).
  update public.notifications n
  set dispatched_at = now(), dispatch_retry_at = null, dispatch_error = 'recipient_inactive'
  where n.id in (
    select s.id from public.notifications s
    join public.profiles pr on pr.id = s.user_id and pr.role = 'logistics_employee'
    where s.dispatched_at is null
      and (
        not exists (
          select 1 from public.logistics_staff ls where ls.user_id = s.user_id and ls.active
        )
        or (
          s.type in ('trip_confirmed_logistics', 'incident_reported')
          and not exists (
            select 1 from public.logistics_permissions lp
            where lp.user_id = s.user_id and lp.perm = 'trips.view'
          )
        )
      )
    for update of s skip locked
  );

  return query
  with due as (
    select n.id,
           n.push_state is null as push_pending,
           n.email_state is null or n.email_state = 'in_flight' as email_pending
    from public.notifications n
    where n.dispatched_at is null
      and n.created_at >= now() - interval '1 day'
      and (n.dispatch_retry_at is null or n.dispatch_retry_at <= now())
    order by n.created_at, n.id
    limit p_limit
    for update skip locked
  ),
  claimed as (
    update public.notifications n
    set dispatch_attempts = n.dispatch_attempts + 1,
        dispatch_retry_at = now() + make_interval(secs => p_lease_seconds),
        push_state = case
          when n.push_state is null then 'in_flight'
          when n.push_state = 'in_flight' then 'unknown'
          else n.push_state
        end,
        email_state = case when d.email_pending then 'in_flight' else n.email_state end
    from due d
    where n.id = d.id
    returning n.*, d.push_pending, d.email_pending
  )
  select c.id, c.user_id, c.type, c.data, c.created_at, c.dispatch_attempts::integer,
         c.push_pending, c.email_pending,
         u.email::text, p.role,
         coalesce(
           (select array_agg(t.token order by t.last_seen_at desc, t.id) from public.push_tokens t where t.user_id = c.user_id),
           '{}'
         )
  from claimed c
  join auth.users u on u.id = c.user_id
  left join public.profiles p on p.id = c.user_id
  order by c.created_at, c.id;
end;
$$;
