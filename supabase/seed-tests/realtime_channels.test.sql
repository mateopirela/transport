-- AWS10 · Who may subscribe to each AppSync Events channel, on the demo seed:
-- realtime_channel_allowed answers with the caller's RLS policies, so nobody
-- subscribes to the signals of rows they could not read. The AppSync
-- authorizer (infra/functions/realtime-authorizer) asks it with the user's
-- token before every connect and subscribe.
--
--   supabase test db supabase/seed-tests
begin;
create extension if not exists pgtap with schema extensions;

select plan(34);

create schema tests;
grant usage on schema tests to authenticated;

create function tests.login(p_id uuid)
returns void
language sql
as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;

-- As the user: set the token, switch to authenticated, answer, switch back.
create function tests.allowed(p_user uuid, p_channel text)
returns boolean
language plpgsql
as $$
declare
  v boolean;
begin
  perform tests.login(p_user);
  execute 'set local role authenticated';
  v := public.realtime_channel_allowed(p_channel);
  execute 'reset role';
  return v;
end;
$$;

create table tests.ids (name text primary key, id uuid);
insert into tests.ids values
  ('admin', '5eed0001-0000-4000-8000-000000000001'),
  ('ana', '5eed0001-0000-4000-8000-000000000002'),      -- shipper, Aceros del Norte (load 01, load 26)
  ('luis', '5eed0001-0000-4000-8000-000000000003'),     -- shipper, another company
  ('jorge', '5eed0001-0000-4000-8000-000000000005'),    -- manager, Transportes Regios (negotiation 01)
  ('carmen', '5eed0001-0000-4000-8000-000000000006'),   -- manager, Fletes Tapatíos (no negotiation on load 01)
  ('jose', '5eed0001-0000-4000-8000-000000000007'),     -- hombre-camión (negotiation 02 on load 01)
  ('logistics', '5eed0001-0000-4000-8000-000000000015'),
  ('load01', '5eed0005-0000-4000-8000-000000000001'),
  ('load26', '5eed0005-0000-4000-8000-000000000026'),
  ('neg01', '5eed0006-0000-4000-8000-000000000001'),
  ('neg02', '5eed0006-0000-4000-8000-000000000002'),
  ('regios', '5eed0002-0000-4000-8000-000000000004'),
  ('jose_co', '5eed0002-0000-4000-8000-000000000006');
insert into tests.ids
select 'conv01', c.id from public.conversations c
where c.negotiation_id = '5eed0006-0000-4000-8000-000000000001' and c.kind = 'negotiation';

create function tests.id(p_name text) returns uuid language sql stable as $$ select id from tests.ids where name = p_name $$;
-- A name from tests.ids, or a user id.
create function tests.ok(p_user text, p_channel text) returns boolean language plpgsql as $$
begin
  if p_user ~ '^[0-9a-f-]{36}$' then
    return tests.allowed(p_user::uuid, p_channel);
  end if;
  return tests.allowed(tests.id(p_user), p_channel);
end;
$$;

-- A change request of Ana (P2: every account submits its own).
insert into public.pipeline_requests (id, submitted_by, description)
values ('a1000000-0000-4000-8000-000000000001', tests.id('ana'), 'Cambiar el color del botón principal');
insert into tests.ids values ('req', 'a1000000-0000-4000-8000-000000000001');

select isnt(tests.id('conv01'), null, 'the seed has the chat of negotiation 01');

-- ---------------------------------------------------------------------------
-- Connect and malformed channels
-- ---------------------------------------------------------------------------
select ok(tests.ok('ana', null), 'a signed-in user may connect');
select set_config('request.jwt.claims', '', true);
select is(public.realtime_channel_allowed(null), false, 'without a token nobody connects (as the owner, no claims)');
select is(public.realtime_channel_allowed('/chat/' || tests.id('conv01')), false, 'without a token nobody subscribes');
select ok(not tests.ok('admin', '/chat/*'), 'no wildcard subscriptions, not even for an admin');
select ok(not tests.ok('admin', '/chat'), 'no namespace-wide subscriptions');
select ok(not tests.ok('ana', '/user/' || upper(tests.id('ana')::text)), 'ids must be lower case');
select ok(not tests.ok('admin', '/refresh/unknown-kind/' || tests.id('load01')), 'an unknown kind is refused');
select ok(not tests.ok('admin', '/refresh/offers-load/' || tests.id('load01') || '/' || tests.id('regios')),
  'a kind with the wrong number of ids is refused');

-- ---------------------------------------------------------------------------
-- Per user
-- ---------------------------------------------------------------------------
select ok(tests.ok('ana', '/user/' || tests.id('ana')), 'a user subscribes to their own notifications');
select ok(not tests.ok('luis', '/user/' || tests.id('ana')), 'nobody subscribes to another user''s notifications');
select ok(not tests.ok('admin', '/user/' || tests.id('ana')), 'not even an admin');
select ok(tests.ok('ana', '/refresh/pipeline-requests-of/' || tests.id('ana')), 'a user follows their own change requests');
select ok(not tests.ok('luis', '/refresh/pipeline-requests-of/' || tests.id('ana')), 'but not anyone else''s');
select ok(tests.ok('ana', '/refresh/pipeline-request/' || tests.id('req'))
          and tests.ok('ana', '/refresh/pipeline-steps/' || tests.id('req')),
  'the submitter follows the request and its steps');
select ok(not tests.ok('luis', '/refresh/pipeline-request/' || tests.id('req'))
          and not tests.ok('luis', '/refresh/pipeline-steps/' || tests.id('req')),
  'another account follows neither');

-- ---------------------------------------------------------------------------
-- Chat
-- ---------------------------------------------------------------------------
select ok(tests.ok('ana', '/chat/' || tests.id('conv01')), 'the shipper subscribes to its negotiation chat');
select ok(tests.ok('jorge', '/chat/' || tests.id('conv01')), 'so does the carrier of that negotiation');
select ok(not tests.ok('jose', '/chat/' || tests.id('conv01')), 'a competing carrier on the same load does not');
select ok(not tests.ok('luis', '/chat/' || tests.id('conv01')), 'another shipper does not');
select ok(tests.ok('admin', '/chat/' || tests.id('conv01')), 'an admin (aal2) reads every chat, as today');
select ok(not tests.ok('ana', '/chat/' || gen_random_uuid()), 'a conversation that does not exist is refused');

-- ---------------------------------------------------------------------------
-- Offers
-- ---------------------------------------------------------------------------
select ok(tests.ok('ana', '/refresh/offers-load/' || tests.id('load01')), 'the shipper follows every offer of its load');
select ok(not tests.ok('jorge', '/refresh/offers-load/' || tests.id('load01')),
  'a carrier does not follow the whole load (it would learn when competitors bid)');
select ok(not tests.ok('luis', '/refresh/offers-load/' || tests.id('load01')), 'another shipper does not');
select ok(tests.ok('admin', '/refresh/offers-load/' || tests.id('load01')), 'an admin does');
select ok(not tests.ok('ana', '/refresh/offers-load/' || tests.id('load26')),
  'the client of a brokered load does not follow the carriers'' offers (they are Transport''s)');
select ok(tests.ok('logistics', '/refresh/offers-load/' || tests.id('load26')), 'logistics follows the brokered load');
select ok(tests.ok('jorge', '/refresh/offers-carrier/' || tests.id('load01') || '/' || tests.id('regios')),
  'a carrier manager follows its own offers on the load');
select ok(not tests.ok('jose', '/refresh/offers-carrier/' || tests.id('load01') || '/' || tests.id('regios')),
  'a competing carrier does not follow them');
select ok(not tests.ok('ana', '/refresh/offers-carrier/' || tests.id('load01') || '/' || tests.id('regios')),
  'the carrier channel is for the carrier only (the shipper follows offers-load)');
select ok(tests.ok('jorge', '/refresh/offers-negotiation/' || tests.id('neg01'))
          and tests.ok('ana', '/refresh/offers-negotiation/' || tests.id('neg01')),
  'both parties follow their negotiation');
select ok(not tests.ok('jorge', '/refresh/offers-negotiation/' || tests.id('neg02'))
          and not tests.ok('carmen', '/refresh/offers-negotiation/' || tests.id('neg01')),
  'nobody follows a negotiation they are not part of');

-- Coordinators: the carrier channel follows the offers policy (by business unit).
select is(
  array(select tests.ok(u, '/refresh/offers-carrier/' || tests.id('load01') || '/' || tests.id('regios'))
        from unnest(array['5eed0001-0000-4000-8000-000000000011', '5eed0001-0000-4000-8000-000000000012']) u
        order by u),
  array(select tests.ok(u, '/refresh/offers-negotiation/' || tests.id('neg01'))
        from unnest(array['5eed0001-0000-4000-8000-000000000011', '5eed0001-0000-4000-8000-000000000012']) u
        order by u),
  'a coordinator follows its company''s offers on a load only if it sees that negotiation'
);

select * from finish();
rollback;
