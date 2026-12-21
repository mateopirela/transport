-- Retire direct client <-> carrier negotiation.
--
-- Final flow: the client creates the load, Logistica quotes, the client accepts,
-- Logistica offers it, the carrier bids, Logistica negotiates, the coordinator
-- assigns, and the client follows the trip. The client no longer negotiates.
--
-- This migration only revokes and drops write paths. Historical rows in
-- negotiations and offers are kept untouched, and the Logistica <-> carrier
-- flow is not modified. The current schema is inspected dynamically through the
-- catalogs, so the migration applies cleanly whichever client-side objects exist.

-- 1. Revoke execute on client-facing negotiation RPCs.
--    Only functions named client_* or shipper_* that involve negotiation or
--    counteroffers are affected. Quote acceptance functions are excluded on purpose.
do $$
declare
  fn record;
begin
  for fn in
    select
      p.oid,
      p.proname,
      pg_get_function_identity_arguments(p.oid) as args
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prokind = 'f'
      and p.proname ~ '^(client|shipper)_.*(negotiat|counter)'
      and p.proname !~ '(quote|quotation|cotiz)'
  loop
    execute format(
      'revoke all on function public.%I(%s) from public, anon, authenticated',
      fn.proname,
      fn.args
    );
    execute format(
      'comment on function public.%I(%s) is %L',
      fn.proname,
      fn.args,
      'Disabled: the client no longer negotiates directly with carriers. Historical data is preserved.'
    );
    raise notice 'Revoked client negotiation function public.%(%)', fn.proname, fn.args;
  end loop;
end
$$;

-- 2. Revoke execute on well-known candidate names, in case they do not match the pattern above.
do $$
declare
  fn record;
begin
  for fn in
    select
      p.proname,
      pg_get_function_identity_arguments(p.oid) as args
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prokind = 'f'
      and p.proname in (
        'client_start_negotiation',
        'client_counter_offer',
        'client_respond_offer',
        'client_respond_to_offer',
        'client_reject_offer',
        'client_send_negotiation_message',
        'shipper_counter_offer',
        'shipper_respond_offer'
      )
  loop
    execute format(
      'revoke all on function public.%I(%s) from public, anon, authenticated',
      fn.proname,
      fn.args
    );
    raise notice 'Revoked client negotiation function public.%(%)', fn.proname, fn.args;
  end loop;
end
$$;

-- 3. Drop client-facing write policies (insert, update, delete) on negotiation and offer tables.
--    SELECT policies are kept so that historical data stays readable.
--    Logistica, carrier and admin policies are not matched, since only
--    policy names that mention the client or shipper are dropped.
do $$
declare
  pol record;
begin
  for pol in
    select schemaname, tablename, policyname, cmd
    from pg_policies
    where schemaname = 'public'
      and tablename in (
        'negotiations',
        'negotiation_messages',
        'negotiation_events',
        'offers',
        'offer_events'
      )
      and cmd <> 'SELECT'
      and policyname ~* '(client|shipper|cliente)'
  loop
    execute format(
      'drop policy %I on %I.%I',
      pol.policyname,
      pol.schemaname,
      pol.tablename
    );
    raise notice 'Dropped client write policy % on %.%', pol.policyname, pol.schemaname, pol.tablename;
  end loop;
end
$$;

-- 4. Make sure authenticated users cannot write directly to the negotiation tables.
--    Transitions go only through RPCs (security definer) for Logistica and carriers.
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'negotiations',
    'negotiation_messages',
    'negotiation_events',
    'offer_events'
  ]
  loop
    if to_regclass('public.' || tbl) is not null then
      execute format('revoke insert, update, delete on public.%I from anon, authenticated', tbl);
    end if;
  end loop;
end
$$;