-- M4 · Browser notifications (Web Push) for Logística (M-D2,
-- docs/plan-cierre-logistica.md).
--
--   * web_push_subscriptions: one row per browser where somebody of Logística
--     turned the notices on. Only the principal and the active employees
--     register one, with the second factor (N-D6: a client gets none).
--   * The endpoint is an address the dispatcher later sends requests to, so
--     only the push services of the browsers are accepted, by exact host over
--     https (is_web_push_endpoint; the Edge Function checks it again).
--   * A subscription belongs to the account and to the session that turned it
--     on. The web deletes it on sign-out and when another account signs in;
--     if it could not, the session is gone from auth.sessions anyway and the
--     dispatcher deletes the row instead of sending to it.
--   * A third channel of the dispatcher (web_push_state) with the rules of the
--     push: a claim marks it in flight, one that is still in flight when its
--     row is claimed again becomes `unknown` and is not sent twice, and a
--     temporary failure is retried with the same backoff. The routing by
--     permission is the one of L13 (logistics_notice_allowed).
--
-- Revert: turn it off by removing the VAPID keys (nothing is sent and the web
-- hides the button). To remove it, restore claim_notifications and
-- record_notification_dispatch, then drop the table, the column and the
-- functions below.

create function public.is_web_push_endpoint(p_endpoint text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  -- Mirrors normalizeWebPushEndpoint (packages/shared/src/web-push.ts):
  -- Chrome, Edge on Android and Samsung (FCM), Firefox, Safari, Edge (WNS).
  select coalesce(
    char_length(p_endpoint) <= 1024
    and p_endpoint ~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)/[A-Za-z0-9._~:/?&=%+-]+$',
    false
  );
$$;

revoke all on function public.is_web_push_endpoint(text) from public, anon, authenticated;

create table public.web_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  -- The Auth session that registered it: when it ends, so does this.
  session_id uuid not null,
  endpoint text not null constraint web_push_subscriptions_endpoint_allowed
    check (public.is_web_push_endpoint(endpoint)),
  -- The browser's public key (65 bytes) and its secret (16), base64url.
  p256dh text not null constraint web_push_subscriptions_p256dh_format check (p256dh ~ '^B[A-Za-z0-9_-]{86}$'),
  auth_secret text not null constraint web_push_subscriptions_auth_format check (auth_secret ~ '^[A-Za-z0-9_-]{22}$'),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  constraint web_push_subscriptions_endpoint_key unique (endpoint)
);

comment on table public.web_push_subscriptions is
  'Browsers of Logística that receive notices (M4). Written only by register/unregister_web_push_subscription and the dispatcher.';

create index web_push_subscriptions_user_idx on public.web_push_subscriptions (user_id, last_seen_at desc);
create index web_push_subscriptions_session_idx on public.web_push_subscriptions (session_id);

alter table public.web_push_subscriptions enable row level security;
revoke all on table public.web_push_subscriptions from anon, authenticated;
-- Never the keys: nobody needs to read them back.
grant select (id, user_id, endpoint, created_at, last_seen_at) on table public.web_push_subscriptions to authenticated;

create policy web_push_subscriptions_select_own
on public.web_push_subscriptions
for select
to authenticated
using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- RPC: turn the notices on in this browser (also called again on each visit,
-- to follow the current session). A browser that belonged to another account
-- moves to the caller only with the same keys, which only that browser knows.
-- Each account keeps its 10 most recent browsers.
-- ---------------------------------------------------------------------------
create function public.register_web_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_session uuid := nullif((select auth.jwt()) ->> 'session_id', '')::uuid;
begin
  -- Serializes the registrations of an account, so the trim below sees every
  -- browser committed before it.
  perform 1 from public.profiles p where p.id = v_uid for no key update;
  if v_uid is null or not found then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not public.is_logistics() and not (
    coalesce((select auth.jwt()) ->> 'aal', '') = 'aal2'
    and exists (
      select 1 from public.logistics_staff s
      join public.profiles p on p.id = s.user_id and p.role = 'logistics_employee'
      where s.user_id = v_uid and s.active
    )
  ) then
    raise exception 'only Logística gets browser notifications' using errcode = '42501';
  end if;
  -- A token outlives its session for a while: it registers nothing after the
  -- sign-out. Nor does one that names no session (Cognito, D60): nothing would
  -- tell the dispatcher that it ended.
  if v_session is null or not exists (select 1 from auth.sessions s where s.id = v_session and s.user_id = v_uid) then
    raise exception 'the session ended' using errcode = '42501';
  end if;
  if not public.is_web_push_endpoint(p_endpoint)
     or p_p256dh is null or p_p256dh !~ '^B[A-Za-z0-9_-]{86}$'
     or p_auth is null or p_auth !~ '^[A-Za-z0-9_-]{22}$' then
    raise exception 'invalid web push subscription' using errcode = '22023';
  end if;

  insert into public.web_push_subscriptions as w (user_id, session_id, endpoint, p256dh, auth_secret, last_seen_at)
  values (v_uid, v_session, p_endpoint, p_p256dh, p_auth, clock_timestamp())
  on conflict (endpoint) do update
  set user_id = excluded.user_id, session_id = excluded.session_id, p256dh = excluded.p256dh,
      auth_secret = excluded.auth_secret, last_seen_at = excluded.last_seen_at
  where w.user_id = excluded.user_id
     or (w.p256dh = excluded.p256dh and w.auth_secret = excluded.auth_secret);
  if not found then
    raise exception 'the browser belongs to another account' using errcode = '42501';
  end if;

  delete from public.web_push_subscriptions
  where user_id = v_uid
    and id not in (
      select w.id from public.web_push_subscriptions w
      where w.user_id = v_uid order by w.last_seen_at desc, w.id limit 10
    );
end;
$$;

revoke all on function public.register_web_push_subscription(text, text, text) from public, anon;
grant execute on function public.register_web_push_subscription(text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: turn them off in this browser. One's own, or, with the secret of the
-- browser, the one another account left in it. Any signed-in account calls
-- it: whoever signs in next may not be of Logística.
-- ---------------------------------------------------------------------------
create function public.unregister_web_push_subscription(p_endpoint text, p_auth text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  delete from public.web_push_subscriptions w
  where w.endpoint = p_endpoint and (w.user_id = v_uid or w.auth_secret = p_auth);
end;
$$;

revoke all on function public.unregister_web_push_subscription(text, text) from public, anon;
grant execute on function public.unregister_web_push_subscription(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Whoever leaves Logística keeps no subscription: a deactivated employee, or
-- an account that stops being the principal.
-- ---------------------------------------------------------------------------
create function public.web_push_forget_former_staff()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'logistics_staff' then
    delete from public.web_push_subscriptions where user_id = new.user_id;
  else
    delete from public.web_push_subscriptions where user_id = new.id;
  end if;
  return null;
end;
$$;

revoke all on function public.web_push_forget_former_staff() from public, anon, authenticated, service_role;

create trigger logistics_staff_forget_web_push
after update of active on public.logistics_staff
for each row
when (old.active and not new.active)
execute function public.web_push_forget_former_staff();

create trigger profiles_forget_web_push
after update of role on public.profiles
for each row
when (old.role in ('logistics', 'logistics_employee') and new.role is distinct from old.role)
execute function public.web_push_forget_former_staff();

-- ---------------------------------------------------------------------------
-- The third channel. States as push_state; null = pending.
-- ---------------------------------------------------------------------------
alter table public.notifications
  add column web_push_state text
    constraint notifications_web_push_state_check
    check (web_push_state in ('in_flight', 'sent', 'skipped', 'failed', 'unknown'));

-- claim_notifications: its current body (L13, N8), plus the channel. The
-- function that is deployed ignores the two new columns.
do $$
declare
  v_def text := pg_get_functiondef('public.claim_notifications(integer,integer)'::regprocedure);
  r record;
  v_times integer;
begin
  for r in
    select * from (values
      ('push_tokens text[])', 'push_tokens text[], web_push_pending boolean, web_push_subscriptions jsonb)'),
      ('  return query
  with due as (',
       '  -- M4: a browser whose session ended (signed out here or elsewhere, or
  -- revoked) is forgotten, never sent to.
  delete from public.web_push_subscriptions w
  where not exists (select 1 from auth.sessions s where s.id = w.session_id);

  return query
  with due as ('),
      ('n.email_state = ''in_flight'' as email_pending',
       'n.email_state = ''in_flight'' as email_pending,
           n.web_push_state is null as web_push_pending'),
      ('email_state = case when d.email_pending then ''in_flight'' else n.email_state end',
       'email_state = case when d.email_pending then ''in_flight'' else n.email_state end,
        web_push_state = case
          when n.web_push_state is null then ''in_flight''
          when n.web_push_state = ''in_flight'' then ''unknown''
          else n.web_push_state
        end'),
      ('returning n.*, d.push_pending, d.email_pending', 'returning n.*, d.push_pending, d.email_pending, d.web_push_pending'),
      ('           ''{}''
         )
  from claimed c',
       '           ''{}''
         ),
         c.web_push_pending,
         -- Only Logística, and an employee only what their permissions open now.
         case
           when c.web_push_pending
             and (p.role = ''logistics''
                  or (p.role = ''logistics_employee'' and public.logistics_notice_allowed(c.user_id, c.type)))
           then coalesce(
             (select jsonb_agg(
                       jsonb_build_object(''id'', w.id, ''endpoint'', w.endpoint, ''p256dh'', w.p256dh, ''auth'', w.auth_secret)
                       order by w.last_seen_at desc, w.id)
              from public.web_push_subscriptions w where w.user_id = c.user_id),
             ''[]''::jsonb)
           else ''[]''::jsonb
         end
  from claimed c')
    ) as v(old_text, new_text)
  loop
    v_times := (length(v_def) - length(replace(v_def, r.old_text, ''))) / length(r.old_text);
    if v_times <> 1 then
      raise exception 'claim_notifications has % times "%", expected 1', v_times, r.old_text;
    end if;
    v_def := replace(v_def, r.old_text, r.new_text);
  end loop;
  -- The columns it returns change, so it cannot be replaced in place.
  drop function public.claim_notifications(integer, integer);
  execute v_def;
end;
$$;

revoke all on function public.claim_notifications(integer, integer) from public, anon, authenticated;
grant execute on function public.claim_notifications(integer, integer) to service_role;

-- record_notification_dispatch: same as 20261020020000, plus `web_push`. A
-- dispatcher that does not know the channel yet leaves it out: skipped.
create or replace function public.record_notification_dispatch(p_results jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  -- Explicit caller check on top of the grants (see claim_notifications).
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if jsonb_typeof(p_results) is distinct from 'array' or jsonb_array_length(p_results) > 500 then
    raise exception 'results must be an array of at most 500 items' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_results) x
    where jsonb_typeof(x) is distinct from 'object'
       or coalesce(x ->> 'push', '') not in ('sent', 'skipped', 'failed', 'retry')
       or coalesce(x ->> 'email', '') not in ('sent', 'skipped', 'failed', 'retry')
       or coalesce(x ->> 'web_push', 'skipped') not in ('sent', 'skipped', 'failed', 'retry')
  ) then
    raise exception 'each result needs push and email outcomes' using errcode = '22023';
  end if;

  with r as (
    select distinct on ((x ->> 'id')::uuid)
           (x ->> 'id')::uuid as id,
           (x ->> 'attempt')::integer as attempt,
           x ->> 'push' as push,
           x ->> 'email' as email,
           coalesce(x ->> 'web_push', 'skipped') as web_push,
           left(nullif(btrim(x ->> 'error'), ''), 1000) as error
    from jsonb_array_elements(p_results) x
    order by (x ->> 'id')::uuid
  ),
  -- Lock first: if a newer claim holds the row, this waits for it and then
  -- re-reads the row, so an old attempt no longer matches and changes nothing.
  planned as (
    select n.id, r.error, n.dispatch_attempts,
           case when n.push_state = 'in_flight'
                then nullif(r.push, 'retry') else n.push_state end as push_state,
           case when n.email_state = 'in_flight'
                then nullif(r.email, 'retry') else n.email_state end as email_state,
           case when n.web_push_state = 'in_flight'
                then nullif(r.web_push, 'retry') else n.web_push_state end as web_push_state
    from r
    join public.notifications n on n.id = r.id
    where n.dispatched_at is null
      and n.dispatch_attempts = r.attempt
    order by n.id
    for update of n
  ),
  outcome as (
    select p.*,
           (p.push_state is not null and p.email_state is not null and p.web_push_state is not null)
             or p.dispatch_attempts >= 5 as finished
    from planned p
  )
  update public.notifications n
  set push_state = x.push_state,
      email_state = x.email_state,
      web_push_state = x.web_push_state,
      dispatched_at = case when x.finished then now() end,
      dispatch_retry_at = case
        when x.finished then null
        else now() + make_interval(mins => power(4, x.dispatch_attempts - 1)::integer)
      end,
      dispatch_error = x.error
  from outcome x
  where n.id = x.id
    and n.dispatched_at is null
    and n.dispatch_attempts = x.dispatch_attempts;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC (service role): forget the subscriptions a push service reports as gone.
-- ---------------------------------------------------------------------------
create function public.delete_web_push_subscriptions(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if cardinality(p_ids) > 1000 then
    raise exception 'at most 1000 subscriptions' using errcode = '22023';
  end if;
  delete from public.web_push_subscriptions where id = any (p_ids);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.delete_web_push_subscriptions(uuid[]) from public, anon, authenticated;
grant execute on function public.delete_web_push_subscriptions(uuid[]) to service_role;
