begin;

select plan(5);

-- 1. No client-facing RPC for starting a negotiation with a carrier remains executable.
select is(
  (
    select count(*)::int
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prokind = 'f'
      and p.prorettype <> 'pg_catalog.trigger'::regtype
      and p.proname in (
        'client_start_negotiation',
        'client_open_negotiation',
        'start_client_negotiation',
        'open_client_negotiation',
        'shipper_start_negotiation',
        'client_request_carrier_negotiation'
      )
      and (
        has_function_privilege('authenticated', p.oid, 'EXECUTE')
        or has_function_privilege('anon', p.oid, 'EXECUTE')
      )
  ),
  0,
  'client cannot execute any RPC that starts a negotiation with a carrier'
);

-- 2. No client-facing RPC for responding to, countering or accepting carrier offers remains executable.
select is(
  (
    select count(*)::int
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prokind = 'f'
      and p.prorettype <> 'pg_catalog.trigger'::regtype
      and (
        p.proname ~ '^(client|shipper)_.*(negotiat|counter|carrier_offer|respond_offer|accept_offer|reject_offer)'
        or p.proname ~ '^(respond|counter|accept|reject)_(client|shipper)_(negotiation|offer)'
      )
      and (
        has_function_privilege('authenticated', p.oid, 'EXECUTE')
        or has_function_privilege('anon', p.oid, 'EXECUTE')
      )
  ),
  0,
  'client cannot execute any RPC that responds to, counters or accepts carrier offers'
);

-- 3. No write policy on negotiations lets a client company member change them.
select is(
  (
    select count(*)::int
    from pg_policies
    where schemaname = 'public'
      and tablename = 'negotiations'
      and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
      and (roles::text[] && array['authenticated', 'anon', 'public'])
      and coalesce(qual, '') || ' ' || coalesce(with_check, '')
          ~* '(client_member|has_client_permission|client_company|shipper)'
  ),
  0,
  'no write policy on negotiations grants access to client members'
);

-- 4. No write policy on offers lets a client company member change them.
select is(
  (
    select count(*)::int
    from pg_policies
    where schemaname = 'public'
      and tablename = 'offers'
      and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
      and (roles::text[] && array['authenticated', 'anon', 'public'])
      and coalesce(qual, '') || ' ' || coalesce(with_check, '')
          ~* '(client_member|has_client_permission|client_company|shipper)'
  ),
  0,
  'no write policy on offers grants access to client members'
);

-- 5. Historical data is preserved: the negotiation tables still exist.
select ok(
  to_regclass('public.negotiations') is not null
  and to_regclass('public.offers') is not null,
  'historical negotiations and offers tables are preserved'
);

select * from finish();

rollback;