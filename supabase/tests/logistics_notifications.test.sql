-- pgTAP: logistics notification events.
-- Each event notifies the logistics owner and the employees who hold the
-- notifications permission, and nobody else. The expiry and overdue jobs are
-- idempotent, notifications are readable only by their recipient (RLS), and
-- neither the client's private rate nor the carrier's reaches the other side.

begin;

select plan(62);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

-- Sentinel amounts, used to detect rate leaks across counterparties.
-- client rate: 98765.43  |  carrier rate: 43210.98

insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner@logistics.test', '{"role":"logistics"}'),
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'employee-ok@logistics.test', '{"role":"logistics"}'),
  ('00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'employee-no@logistics.test', '{"role":"logistics"}'),
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'client@shipper.test', '{"role":"client"}'),
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'carrier@fleet.test', '{"role":"carrier"}')
on conflict (id) do nothing;

-- Make sure profiles carry the expected roles even if the signup trigger
-- already created them with a default.
update public.profiles set role = 'logistics' where id in (
  '00000000-0000-0000-0000-0000000000a1',
  '00000000-0000-0000-0000-0000000000a2',
  '00000000-0000-0000-0000-0000000000a3'
);
update public.profiles set role = 'client' where id = '00000000-0000-0000-0000-0000000000b1';
update public.profiles set role = 'carrier' where id = '00000000-0000-0000-0000-0000000000c1';

-- Employee a2 is authorized to receive notifications; a3 is not.
insert into public.logistics_employee_permissions (owner_id, employee_id, permission)
values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2', 'notifications'),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a3', 'loads');

-- Counting helper.
create function pg_temp.n(p_user uuid, p_type text)
returns bigint
language sql
as $$
  select count(*) from public.notifications
  where user_id = p_user and type::text = p_type;
$$;

-- Load owned by the client, handled by the logistics owner.
insert into public.loads (id, client_id, logistics_id, status, origin, destination, client_rate)
values (
  '00000000-0000-0000-0000-00000000d001',
  '00000000-0000-0000-0000-0000000000b1',
  '00000000-0000-0000-0000-0000000000a1',
  'draft', 'Monterrey', 'Guadalajara', 98765.43
);

-- ---------------------------------------------------------------------------
-- Fire the events (as the DB owner, so the triggers run)
-- ---------------------------------------------------------------------------

-- 1. Load submitted by the client.
update public.loads set status = 'submitted'
where id = '00000000-0000-0000-0000-00000000d001';

-- 2. Quote accepted by the client.
update public.loads set status = 'quote_accepted'
where id = '00000000-0000-0000-0000-00000000d001';

-- 3. Quote rejected by the client (second load).
insert into public.loads (id, client_id, logistics_id, status, origin, destination, client_rate)
values (
  '00000000-0000-0000-0000-00000000d002',
  '00000000-0000-0000-0000-0000000000b1',
  '00000000-0000-0000-0000-0000000000a1',
  'quoted', 'Monterrey', 'Guadalajara', 98765.43
);
update public.loads set status = 'quote_rejected'
where id = '00000000-0000-0000-0000-00000000d002';

-- 4. Carrier offer received on the published load.
insert into public.load_offers (id, load_id, carrier_id, status, carrier_rate)
values (
  '00000000-0000-0000-0000-00000000e001',
  '00000000-0000-0000-0000-00000000d001',
  '00000000-0000-0000-0000-0000000000c1',
  'submitted', 43210.98
);

-- 5. Trip confirmed (offer hired).
update public.load_offers set status = 'accepted'
where id = '00000000-0000-0000-0000-00000000e001';

-- 6. Incident reported on the trip.
insert into public.trip_incidents (id, load_id, reported_by, kind, description)
values (
  '00000000-0000-0000-0000-00000000f001',
  '00000000-0000-0000-0000-00000000d001',
  '00000000-0000-0000-0000-0000000000c1',
  'delay', 'Retraso por trafico'
);

-- 7. Document about to expire.
insert into public.documents (id, owner_id, kind, expires_at)
values (
  '00000000-0000-0000-0000-00000000a0d1',
  '00000000-0000-0000-0000-0000000000c1',
  'insurance',
  current_date + 5
);

-- 8. Overdue payment.
insert into public.payments (id, load_id, payer_id, payee_id, status, due_date)
values (
  '00000000-0000-0000-0000-00000000a0e1',
  '00000000-0000-0000-0000-00000000d001',
  '00000000-0000-0000-0000-0000000000b1',
  '00000000-0000-0000-0000-0000000000a1',
  'pending',
  current_date - 3
);

select public.enqueue_expiring_document_notifications();
select public.enqueue_overdue_payment_notifications();

-- ---------------------------------------------------------------------------
-- Owner receives every event
-- ---------------------------------------------------------------------------

select ok(
  pg_temp.n('00000000-0000-0000-0000-0000000000a1', t) >= 1,
  'owner is notified of ' || t
)
from unnest(array[
  'load_submitted',
  'quote_accepted',
  'quote_rejected',
  'carrier_offer_received',
  'trip_confirmed',
  'trip_incident',
  'document_expiring',
  'payment_overdue'
]) as t;

-- ---------------------------------------------------------------------------
-- Authorized employee receives every event
-- ---------------------------------------------------------------------------

select ok(
  pg_temp.n('00000000-0000-0000-0000-0000000000a2', t) >= 1,
  'authorized employee is notified of ' || t
)
from unnest(array[
  'load_submitted',
  'quote_accepted',
  'quote_rejected',
  'carrier_offer_received',
  'trip_confirmed',
  'trip_incident',
  'document_expiring',
  'payment_overdue'
]) as t;

-- ---------------------------------------------------------------------------
-- Unauthorized employee receives nothing
-- ---------------------------------------------------------------------------

select is(
  pg_temp.n('00000000-0000-0000-0000-0000000000a3', t),
  0::bigint,
  'unauthorized employee is not notified of ' || t
)
from unnest(array[
  'load_submitted',
  'quote_accepted',
  'quote_rejected',
  'carrier_offer_received',
  'trip_confirmed',
  'trip_incident',
  'document_expiring',
  'payment_overdue'
]) as t;

-- ---------------------------------------------------------------------------
-- Logistics-only events never reach the client
-- ---------------------------------------------------------------------------

select is(
  pg_temp.n('00000000-0000-0000-0000-0000000000b1', t),
  0::bigint,
  'client is not notified of logistics-only event ' || t
)
from unnest(array[
  'load_submitted',
  'carrier_offer_received',
  'trip_incident',
  'document_expiring'
]) as t;

-- ---------------------------------------------------------------------------
-- Logistics-only events never reach the carrier
-- ---------------------------------------------------------------------------

select is(
  pg_temp.n('00000000-0000-0000-0000-0000000000c1', t),
  0::bigint,
  'carrier is not notified of logistics-only event ' || t
)
from unnest(array[
  'load_submitted',
  'quote_accepted',
  'quote_rejected',
  'carrier_offer_received'
]) as t;

-- ---------------------------------------------------------------------------
-- Idempotent expiry / overdue jobs
-- ---------------------------------------------------------------------------

create temp table before_counts as
select
  (select count(*) from public.notifications where type::text = 'document_expiring') as expiring,
  (select count(*) from public.notifications where type::text = 'payment_overdue') as overdue;

select public.enqueue_expiring_document_notifications();
select public.enqueue_overdue_payment_notifications();

select is(
  (select count(*) from public.notifications where type::text = 'document_expiring'),
  (select expiring from before_counts),
  'running the expiry job twice does not duplicate notifications'
);

select is(
  (select count(*) from public.notifications where type::text = 'payment_overdue'),
  (select overdue from before_counts),
  'running the overdue job twice does not duplicate notifications'
);

select is(
  (select count(*) from (
     select dedup_key from public.notifications
     where type::text in ('document_expiring', 'payment_overdue')
       and dedup_key is not null
     group by user_id, dedup_key
     having count(*) > 1
   ) d),
  0::bigint,
  'no duplicate dedup_key per recipient for scheduled notifications'
);

-- A document that is far from expiring does not notify.
insert into public.documents (id, owner_id, kind, expires_at)
values (
  '00000000-0000-0000-0000-00000000a0d2',
  '00000000-0000-0000-0000-0000000000c1',
  'license',
  current_date + 365
);
select public.enqueue_expiring_document_notifications();

select is(
  (select count(*) from public.notifications
   where type::text = 'document_expiring'
     and payload::text like '%00000000-0000-0000-0000-00000000a0d2%'),
  0::bigint,
  'a document that is not close to expiring does not notify'
);

-- A paid payment is not reported as overdue.
insert into public.payments (id, load_id, payer_id, payee_id, status, due_date)
values (
  '00000000-0000-0000-0000-00000000a0e2',
  '00000000-0000-0000-0000-00000000d001',
  '00000000-0000-0000-0000-0000000000b1',
  '00000000-0000-0000-0000-0000000000a1',
  'paid',
  current_date - 10
);
select public.enqueue_overdue_payment_notifications();

select is(
  (select count(*) from public.notifications
   where type::text = 'payment_overdue'
     and payload::text like '%00000000-0000-0000-0000-00000000a0e2%'),
  0::bigint,
  'a paid payment does not generate an overdue notification'
);

-- ---------------------------------------------------------------------------
-- Rate isolation: payloads never carry the counterparty's private rate
-- ---------------------------------------------------------------------------

select is(
  (select count(*) from public.notifications
   where user_id = '00000000-0000-0000-0000-0000000000c1'
     and (payload::text like '%98765%' or payload::text like '%client_rate%')),
  0::bigint,
  'carrier notifications never include the client rate'
);

select is(
  (select count(*) from public.notifications
   where user_id = '00000000-0000-0000-0000-0000000000b1'
     and (payload::text like '%43210%' or payload::text like '%carrier_rate%')),
  0::bigint,
  'client notifications never include the carrier rate'
);

select is(
  (select count(*) from public.notifications
   where user_id = '00000000-0000-0000-0000-0000000000a2'
     and (payload::text like '%98765%' or payload::text like '%43210%'
          or payload::text like '%client_rate%' or payload::text like '%carrier_rate%')),
  0::bigint,
  'employee notifications do not embed rates (financial data needs its own permission)'
);

-- ---------------------------------------------------------------------------
-- RLS: a user only reads their own notifications
-- ---------------------------------------------------------------------------

set local role authenticated;

-- Owner
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);

select ok(
  (select count(*) from public.notifications) > 0,
  'owner can read their notifications'
);
select is(
  (select count(*) from public.notifications
   where user_id <> '00000000-0000-0000-0000-0000000000a1'),
  0::bigint,
  'owner cannot read notifications of other users'
);

-- Authorized employee
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);

select ok(
  (select count(*) from public.notifications) > 0,
  'authorized employee can read their notifications'
);
select is(
  (select count(*) from public.notifications
   where user_id <> '00000000-0000-0000-0000-0000000000a2'),
  0::bigint,
  'authorized employee cannot read notifications of other users'
);

-- Unauthorized employee
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);

select is(
  (select count(*) from public.notifications),
  0::bigint,
  'unauthorized employee sees no logistics notifications'
);

-- Client
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true);

select is(
  (select count(*) from public.notifications
   where user_id <> '00000000-0000-0000-0000-0000000000b1'),
  0::bigint,
  'client cannot read notifications of other users'
);
select is(
  (select count(*) from public.notifications
   where type::text in ('carrier_offer_received', 'trip_incident', 'document_expiring')),
  0::bigint,
  'client cannot read logistics-only notification types'
);

-- Carrier
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);

select is(
  (select count(*) from public.notifications
   where user_id <> '00000000-0000-0000-0000-0000000000c1'),
  0::bigint,
  'carrier cannot read notifications of other users'
);
select is(
  (select count(*) from public.notifications
   where type::text in ('load_submitted', 'quote_accepted', 'quote_rejected')),
  0::bigint,
  'carrier cannot read client quote notifications'
);

-- Users cannot forge notifications for someone else.
select throws_ok(
  $$insert into public.notifications (user_id, type, payload)
    values ('00000000-0000-0000-0000-0000000000a1', 'trip_incident', '{}'::jsonb)$$,
  null,
  null,
  'carrier cannot insert notifications directly'
);

-- Users cannot modify someone else's notification.
select is(
  (with u as (
     update public.notifications set read_at = now()
     where user_id = '00000000-0000-0000-0000-0000000000a1'
     returning 1
   ) select count(*) from u),
  0::bigint,
  'carrier cannot mark the owner notifications as read'
);

-- Anonymous users read nothing.
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

select is(
  (select count(*) from public.notifications),
  0::bigint,
  'anonymous users read no notifications'
);

reset role;

select * from finish();

rollback;