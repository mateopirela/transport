-- Q5 · The client asks for an urgent quote (docs/decisiones.md, Q-D1 to Q-D4).
--
--   * load_client_prices.urgent_requested_at / urgent_requested_by: when the
--     client asked and who. It is here and not in loads because the carriers
--     read the row of a load, and no carrier path reads this table. No API role
--     writes it, and no payload of a form reaches these columns.
--   * request_urgent_quote(load) is what marks it: the main administrator of the
--     client or an employee with loads.send, only while Logística owes a quote
--     (the load was never priced, or the client turned the price down). Asking
--     twice changes nothing. The form sends the load first and calls this next.
--   * The mark belongs to that request. A quote answers it and clears it, so a
--     price turned down later, or withdrawn by a correction, does not come back
--     as urgent by itself: the client asks again. A correction before the quote
--     keeps it, because it is still the same request.
--   * The notice is the one of a new request (brokered_load_requested) with
--     `urgent: true`: same people, same permission, same screen. While the
--     normal one is still queued and unread, the urgent one takes its place, so
--     a load sent as urgent tells once.
--   * What Logística and the admins read puts the urgent requests first. The
--     loads picked up within 48 hours (logistics_home_urgent_loads) are another
--     thing and do not change.
--
-- Lock order, the same as everywhere: load, load_client_prices, companies.
--
-- Revert: drop request_urgent_quote (nothing is marked any more) and clear the
-- two columns; the reads keep working.

create or replace function pg_temp.patch_function(p_function regprocedure, p_from text, p_to text, p_times integer)
returns void
language plpgsql
as $$
declare
  v_def text := pg_get_functiondef(p_function);
  v_times integer := (length(v_def) - length(replace(v_def, p_from, ''))) / length(p_from);
begin
  if v_times <> p_times then
    raise exception '% has % times "%", expected %', p_function, v_times, p_from, p_times;
  end if;
  execute replace(v_def, p_from, p_to);
end;
$$;

-- As in 20270115000100_correct_load.sql: new arguments or returned columns need
-- the function dropped first. The grants are the ones all of these had.
create or replace function pg_temp.recreate_function(p_function regprocedure, p_from text[], p_to text[])
returns void
language plpgsql
as $$
declare
  v_def text := pg_get_functiondef(p_function);
  v_comment text := obj_description(p_function::oid, 'pg_proc');
  v_name text := (select p.proname from pg_proc p where p.oid = p_function::oid);
  v_new regprocedure;
begin
  for i in 1 .. cardinality(p_from) loop
    if (length(v_def) - length(replace(v_def, p_from[i], ''))) / length(p_from[i]) <> 1 then
      raise exception '% does not have once "%"', p_function, p_from[i];
    end if;
    v_def := replace(v_def, p_from[i], p_to[i]);
  end loop;
  execute 'drop function ' || p_function::text;
  execute v_def;
  select p.oid::regprocedure into strict v_new
  from pg_proc p where p.proname = v_name and p.pronamespace = 'public'::regnamespace;
  execute format('revoke all on function %s from public, anon', v_new);
  execute format('grant execute on function %s to authenticated, service_role', v_new);
  if v_comment is not null then
    execute format('comment on function %s is %L', v_new, v_comment);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. The mark
-- ---------------------------------------------------------------------------
alter table public.load_client_prices
  add column urgent_requested_at timestamptz,
  add column urgent_requested_by uuid references auth.users (id) on delete set null,
  add constraint load_client_prices_urgent_waits check (
    urgent_requested_at is null or status in ('requested', 'rejected')
  );

comment on column public.load_client_prices.urgent_requested_at is
  'Q5: when the client asked for this quote as urgent; null when it did not, or once Logística quoted. Written only by request_urgent_quote.';
comment on column public.load_client_prices.urgent_requested_by is
  'Q5: who of the client asked for it.';

-- A quote answers the request.
select pg_temp.patch_function(
  'public.admin_quote_brokered_load(uuid, bigint, bigint, integer)',
  'rejected_at = null, rejection_reason = null',
  'rejected_at = null, rejection_reason = null,
        urgent_requested_at = null, urgent_requested_by = null', 1);

-- ---------------------------------------------------------------------------
-- 2. RPC: the client asks for the quote as urgent
-- ---------------------------------------------------------------------------
create function public.request_urgent_quote(p_load_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_load public.loads;
  v_quote public.load_client_prices;
begin
  -- Another company's load, one never sent to Logística and a caller without
  -- the permission all read the same: not found.
  select * into v_load from public.loads
  where id = p_load_id and shipper_company_id = public.auth_client_company_id('loads.send')
    and brokered and archived_at is null
  for update;
  if not found then
    raise exception 'load not found' using errcode = '42501';
  end if;
  select * into strict v_quote from public.load_client_prices where load_id = v_load.id for update;
  if not public.lock_company_approved(v_load.shipper_company_id) then
    raise exception 'company is not approved' using errcode = '42501';
  end if;
  if v_load.status <> 'draft' or v_quote.status not in ('requested', 'rejected') then
    raise exception 'there is no quote pending' using errcode = '55000';
  end if;
  -- Already asked: neither the date nor the notice again.
  if v_quote.urgent_requested_at is not null then
    return;
  end if;
  -- Logística could not quote it any more (admin_quote_brokered_load).
  if v_load.pickup_window_end <= clock_timestamp() then
    raise exception 'pickup window already ended' using errcode = '55000';
  end if;

  update public.load_client_prices
  set urgent_requested_at = now(), urgent_requested_by = (select auth.uid())
  where id = v_quote.id;

  -- The notice of the same request that nobody read and the dispatcher never
  -- took gives way to the urgent one. If the dispatcher takes it first, this
  -- waits for it and leaves it: the urgent one is then a second notice.
  delete from public.notifications n
  where n.type = 'brokered_load_requested' and n.data ->> 'loadId' = v_load.id::text
    and n.dispatched_at is null and n.dispatch_attempts = 0 and n.read_at is null;
  perform public.notify_brokered_staff(
    'brokered_load_requested', jsonb_build_object('urgent', true) || public.load_route_data(v_load.id)
  );
end;
$$;

comment on function public.request_urgent_quote(uuid) is
  'Q5: the client (loads.send) asks Logística to quote a load it sent before the others, while the quote is pending. '
  'Asking again changes nothing.';

revoke all on function public.request_urgent_quote(uuid) from public, anon;
grant execute on function public.request_urgent_quote(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. What each side reads: its client, Logística and the admins
-- ---------------------------------------------------------------------------
select pg_temp.recreate_function(
  'public.client_loads()',
  array['reopened_at timestamp with time zone)', 'p.revision, p.reopened_at'],
  array['reopened_at timestamp with time zone, urgent_requested_at timestamp with time zone)',
        'p.revision, p.reopened_at, p.urgent_requested_at']);

-- The urgent requests that wait for a quote first, by pickup among them, also
-- after a price turned down; then the order they had. A
-- load cancelled while it waited keeps its mark, so its status counts too, and
-- one whose pickup window ended cannot be quoted any more: it stops being first.
select pg_temp.recreate_function(
  'public.admin_brokered_loads()',
  array['reopened_at timestamp with time zone)', 'p.revision, p.reopened_at', 'order by (p.status = ''requested'') desc'],
  array['reopened_at timestamp with time zone, urgent_requested_at timestamp with time zone)',
        'p.revision, p.reopened_at, p.urgent_requested_at',
        'order by (l.status = ''draft'' and p.urgent_requested_at is not null and l.pickup_window_end > now()) desc,
           (p.status = ''requested'' or (l.status = ''draft'' and p.urgent_requested_at is not null and l.pickup_window_end > now())) desc']);

select pg_temp.recreate_function(
  'public.logistics_loads(public.load_status[], public.brokered_quote_status[], text, uuid, boolean, text, text, date, date, uuid, integer, integer)',
  array[
    'p_offset integer DEFAULT 0)',
    'reopened_at timestamp with time zone, total_count bigint)',
    'p.revision, p.reopened_at,',
    'and (not coalesce(p_unassigned, false) or r.load_id is null)',
    'order by (p.status in (''requested'', ''rejected'')) desc'
  ],
  array[
    'p_offset integer DEFAULT 0, p_urgent boolean DEFAULT false)',
    'reopened_at timestamp with time zone, urgent_requested_at timestamp with time zone, total_count bigint)',
    'p.revision, p.reopened_at, p.urgent_requested_at,',
    'and (not coalesce(p_unassigned, false) or r.load_id is null)
    and (not coalesce(p_urgent, false) or (l.status = ''draft'' and p.urgent_requested_at is not null and l.pickup_window_end > now()))',
    'order by (l.status = ''draft'' and p.urgent_requested_at is not null and l.pickup_window_end > now()) desc,
           (p.status in (''requested'', ''rejected'')) desc'
  ]);
