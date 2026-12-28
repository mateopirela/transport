-- Security matrix (B24): role x table x operation x "another company", on the
-- demo seed plus a fixture row in every table the seed leaves empty.
--
--   supabase test db supabase/seed-tests
--
-- * Read: for every user of the seed (each role and company), an outsider of
--   each role (approved companies with no relation to the seed) and anon,
--   every row they can read in every table (and Storage object) must belong
--   to their own company, by the ownership rules of tests.ownership.
-- * Update: same check for the rows they manage to update in the tables that
--   accept direct updates. Clients cannot delete (18_security_audit).
-- * RPCs: the outsiders call every client RPC on the seed's rows. Each call
--   must fail, or change nothing and return nothing.
-- * Business units (G1a.2): a coordinator reads only the rows of their
--   business units (tests.unit_ownership), and the coordinator of another
--   business unit of the same company cannot act on them.
--
-- The catalog checks force the matrix to grow with the schema: every table
-- needs an ownership rule and at least one row, and every client RPC needs a
-- call here (or to be on the reviewed list of RPCs scoped to the caller).
begin;
create extension if not exists pgtap with schema extensions;

select plan(51);

create schema tests;
grant usage on schema tests to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Fixtures: the outsiders and a row in every table the seed leaves empty
-- ---------------------------------------------------------------------------
insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('b2400000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'xavier@fuera.test', now(),
   null, '{"role":"shipper","phone":"+525500000000"}', now(), now()),
  ('b2400000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'yolanda@fuera.test', now(),
   null, '{"role":"manager","phone":"+525500000000"}', now(), now()),
  ('b2400000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'zoe@fuera.test', now(),
   '{"provisioned_by": "redeem-invitation"}'::jsonb, '{"role":"operator","phone":"+525500000000"}', now(), now()),
  -- An operator account without a company yet (provisioned by the Edge Function, G2).
  ('b2400000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'walter@fuera.test', now(),
   '{"provisioned_by": "redeem-invitation"}'::jsonb, '{"role":"operator","phone":"+525500000000"}', now(), now()),
  -- An employee of Logística (L1): on the team of the seed's principal.
  ('b2400000-0000-4000-8000-000000000005', 'authenticated', 'authenticated', 'elena@fuera.test', now(),
   null, '{"role":"logistics_employee","phone":"+525500000000"}', now(), now()),
  -- An employee of Aceros del Norte (N8), with one permission.
  ('b2400000-0000-4000-8000-000000000006', 'authenticated', 'authenticated', 'emilio@fuera.test', now(),
   null, '{"role":"shipper","phone":"+525500000000"}', now(), now());
insert into public.companies (id, type, legal_name, rfc, status) values
  ('c2400000-0000-4000-8000-000000000001', 'shipper', 'Envíos Ajenos, S.A. de C.V.', 'EAJ150301KQ3', 'approved'),
  ('c2400000-0000-4000-8000-000000000002', 'carrier', 'Fletes Ajenos, S.A. de C.V.', 'FAJ150301KQ4', 'approved');
update public.profiles set company_id = 'c2400000-0000-4000-8000-000000000001'
where id = 'b2400000-0000-4000-8000-000000000001';
update public.profiles set company_id = 'c2400000-0000-4000-8000-000000000002'
where id in ('b2400000-0000-4000-8000-000000000002', 'b2400000-0000-4000-8000-000000000003');
insert into public.operators (id, company_id, profile_id, full_name) values
  ('d2400000-0000-4000-8000-000000000003', 'c2400000-0000-4000-8000-000000000002',
   'b2400000-0000-4000-8000-000000000003', 'Zoé Ajena');

-- Seed rows used below. T1: trip in unloading (shipper Aceros del Norte,
-- carrier Transportes Regios del Norte, operator Pedro López).
create table tests.vals (name text primary key, id uuid);
insert into tests.vals values
  ('trip', '5eed0008-0000-4000-8000-000000000001'),
  ('vehicle', '5eed0004-0000-4000-8000-000000000002'),
  ('operator', '5eed0003-0000-4000-8000-000000000001'),
  ('operator_without_account', '5eed0003-0000-4000-8000-000000000003'),
  ('shipper_company', '5eed0002-0000-4000-8000-000000000001'),
  ('carrier_company', '5eed0002-0000-4000-8000-000000000004');
insert into tests.vals
select 'trip_conversation', id from public.conversations
where trip_id = '5eed0008-0000-4000-8000-000000000001' and kind = 'trip';
-- H1: the carrier's internal conversation of T1 (never the shipper's).
insert into tests.vals
select 'internal_conversation', id from public.conversations
where trip_id = '5eed0008-0000-4000-8000-000000000001' and kind = 'trip_internal';
insert into tests.vals
select 'negotiation_conversation', id from public.conversations where kind = 'negotiation' order by id limit 1;
insert into tests.vals select 'document', id from public.documents order by id limit 1;
insert into tests.vals select 'pending_document', id from public.documents where status = 'pending_review' limit 1;
insert into tests.vals select 'draft_load', id from public.loads where status = 'draft' limit 1;
insert into tests.vals select 'open_load', id from public.loads where status = 'published' order by id limit 1;
insert into tests.vals select 'negotiating_load', id from public.loads where status = 'negotiating' order by id limit 1;
insert into tests.vals select 'contracted_load', id from public.loads where status = 'contracted' limit 1;
insert into tests.vals select 'pending_offer', id from public.offers where status = 'pending' order by id limit 1;
insert into tests.vals select 'availability', id from public.vehicle_availability order by id limit 1;

create function tests.val(p_name text)
returns uuid
language sql
stable
as $$ select id from tests.vals where name = p_name $$;
grant select on tests.vals to anon, authenticated;

insert into public.audit_log (actor_id, action, table_name, record_id, company_id)
values ('5eed0001-0000-4000-8000-000000000001', 'update', 'companies',
        tests.val('carrier_company'), tests.val('carrier_company'));
insert into public.document_expiry_notices (document_id, threshold_days, expires_at)
values (tests.val('document'), 30, now() + interval '30 days');
insert into public.incidents (id, trip_id, kind, description, occurred_at, reported_by, reporter_role)
values ('e2400000-0000-4000-8000-000000000001', tests.val('trip'), 'delay', 'Tráfico en la caseta', now(),
        '5eed0001-0000-4000-8000-000000000008', 'operator');
insert into tests.vals values ('incident', 'e2400000-0000-4000-8000-000000000001');
insert into public.location_consents (user_id, policy_version, platform)
values ('5eed0001-0000-4000-8000-000000000008', '2026-10-01', 'android');
insert into public.message_reads (conversation_id, user_id, last_read_at)
values (tests.val('trip_conversation'), '5eed0001-0000-4000-8000-000000000002', now());
insert into public.operator_invitations (id, company_id, operator_id, email, code_hash, expires_at)
values ('f2400000-0000-4000-8000-000000000001', tests.val('carrier_company'), tests.val('operator_without_account'),
        -- History row (the codes were retired by G2): hash of a normalized code (the old RPC dropped
        -- spaces and dashes and upper-cases it).
        'zoe@fuera.test', sha256(convert_to('B24INVITECODE', 'UTF8')), now() + interval '1 day');
insert into tests.vals values ('invitation', 'f2400000-0000-4000-8000-000000000001');
-- Invitation links (G1b): a coordinator invitation of the carrier and an
-- operator invitation of "Corredor MTY–GDL", both with a fixed token.
insert into public.invitations (id, company_id, kind, business_unit_ids, token_hash, expires_at, created_by)
values ('f2400000-0000-4000-8000-000000000002', tests.val('carrier_company'), 'coordinator',
        array(select id from public.business_units where company_id = tests.val('carrier_company') order by name),
        sha256(convert_to(rpad('b24coordinatorlink', 43, '0'), 'UTF8')), now() + interval '1 day',
        '5eed0001-0000-4000-8000-000000000005'),
       ('f2400000-0000-4000-8000-000000000003', tests.val('carrier_company'), 'operator',
        array[(select business_unit_id from public.operators where id = tests.val('operator'))],
        sha256(convert_to(rpad('b24operatorlink', 43, '0'), 'UTF8')), now() + interval '1 day',
        '5eed0001-0000-4000-8000-000000000011');
insert into tests.vals values ('link_invitation', 'f2400000-0000-4000-8000-000000000003');
-- Equipo de Logística (L1): an employee with a permission and an invitation
-- link of an employee, both of the seed's principal.
insert into public.logistics_staff (user_id, invited_by)
values ('b2400000-0000-4000-8000-000000000005', '5eed0001-0000-4000-8000-000000000015');
insert into public.logistics_permissions (user_id, perm, granted_by)
values ('b2400000-0000-4000-8000-000000000005', 'loads.view', '5eed0001-0000-4000-8000-000000000015');
insert into public.invitations (id, company_id, kind, business_unit_ids, token_hash, expires_at, created_by)
values ('f2400000-0000-4000-8000-000000000004', null, 'logistics_employee', '{}',
        sha256(convert_to(rpad('b24logisticsemployeelink', 43, '0'), 'UTF8')), now() + interval '1 day',
        '5eed0001-0000-4000-8000-000000000015');
-- ...who is in charge of the seed's brokered load (L3).
insert into public.load_responsibles (load_id, responsible_id, assigned_by)
values ('5eed0005-0000-4000-8000-000000000026', 'b2400000-0000-4000-8000-000000000005',
        '5eed0001-0000-4000-8000-000000000015');
-- Equipo del cliente (N8): the employee's permission and a pending link of their company.
update public.profiles set company_id = '5eed0002-0000-4000-8000-000000000001'
where id = 'b2400000-0000-4000-8000-000000000006';
insert into public.client_permissions (user_id, perm) values ('b2400000-0000-4000-8000-000000000006', 'trips.view');
insert into public.invitations (id, company_id, kind, business_unit_ids, invitee_name, client_permissions, token_hash,
                                expires_at, created_by)
values ('f2400000-0000-4000-8000-000000000006', '5eed0002-0000-4000-8000-000000000001', 'client_employee', '{}',
        'Ajena', '{loads.view}', sha256(convert_to(rpad('b24clientemployeelink', 43, '0'), 'UTF8')),
        now() + interval '1 day', '5eed0001-0000-4000-8000-000000000002');
insert into tests.vals values ('client_employee', 'b2400000-0000-4000-8000-000000000006'),
  ('client_employee_company', '5eed0002-0000-4000-8000-000000000001'),
  ('client_employee_invitation', 'f2400000-0000-4000-8000-000000000006');
insert into tests.vals select 'client_principal', user_id from public.client_members
where company_id = '5eed0002-0000-4000-8000-000000000001' and is_principal;
insert into tests.vals values ('logistics_employee', 'b2400000-0000-4000-8000-000000000005'),
  ('logistics_employee_invitation', 'f2400000-0000-4000-8000-000000000004');
-- ...and a link Logística sent to a client (L9), for the list and the revoking.
insert into public.invitations (id, company_id, kind, business_unit_ids, token_hash, expires_at, created_by)
values ('f2400000-0000-4000-8000-000000000009', null, 'client_company', '{}',
        sha256(convert_to(rpad('b24clientcompanylink', 43, '0'), 'UTF8')), now() + interval '1 day',
        '5eed0001-0000-4000-8000-000000000015');
insert into tests.vals values ('company_invitation', 'f2400000-0000-4000-8000-000000000009');
-- ...and one review of a document, for the history (L9).
insert into public.verification_reviews (subject, company_id, document_id, requirement_name, previous_status, status,
                                         notes, reviewer_id, reviewer_role)
select 'document', d.company_id, d.id, 'Fixture de la matriz', 'pending_review', 'correction_requested', 'Ajeno',
       '5eed0001-0000-4000-8000-000000000015', 'logistics'
from public.documents d order by d.id limit 1;
-- ...and one check of a constancia (M3), for the admin only, on a document the
-- seed did not check already (its ids are random).
insert into public.document_source_checks (document_id, state, reasons, rfc, legal_name)
select d.id, 'mismatch', '{sat_not_found}', c.rfc, c.legal_name
from public.documents d join public.companies c on c.id = d.company_id
where not exists (select 1 from public.document_source_checks x where x.document_id = d.id)
order by d.id limit 1;
-- Finanzas de Logística (L10): one expense, one fixed cost and one budget.
insert into public.finance_expenses (id, spent_on, amount_cents, kind, description)
values ('f2400000-0000-4000-8000-000000000005', current_date - 1, 100, 'fuel', 'Fixture de la matriz');
insert into public.finance_fixed_costs (id, name, kind, amount_cents, starts_on)
values ('f2400000-0000-4000-8000-000000000006', 'Fixture de la matriz', 'rent', 100, date_trunc('month', current_date)::date);
insert into public.finance_budgets (id, month, kind, amount_cents)
values ('f2400000-0000-4000-8000-000000000007', date_trunc('month', current_date)::date, 'fuel', 100);
-- Margen mínimo y aprobaciones (L5): a request of the matrix's employee on an offer of the seed.
insert into public.logistics_margin_approvals (offer_id, load_id, requested_by, amount_cents, client_price_cents, margin_cents, min_margin_cents)
select o.id, o.load_id, 'b2400000-0000-4000-8000-000000000005', 1000, 1200, 200, 300 from public.offers o limit 1;
-- O1: one payment of the seed taken out, and one that counts for the calls below.
insert into public.freight_payment_reversals (payment_id, reason)
select p.id, 'Fixture de la matriz' from public.freight_payments p order by p.created_at, p.id limit 1;
insert into tests.vals select 'payment', p.id from public.freight_payments p
where not exists (select 1 from public.freight_payment_reversals r where r.payment_id = p.id) order by p.created_at desc, p.id limit 1;
insert into tests.vals values ('finance_expense', 'f2400000-0000-4000-8000-000000000005'),
  ('finance_fixed_cost', 'f2400000-0000-4000-8000-000000000006');
-- The business units of the carrier, by id: an outsider cannot read them, so
-- the RPC calls below must name them, not look them up.
insert into tests.vals select 'corredor_unit', business_unit_id from public.operators where id = tests.val('operator');
insert into tests.vals select 'regional_unit', id from public.business_units
where company_id = tests.val('carrier_company') and id <> tests.val('corredor_unit');
-- An operator row of "Corredor MTY–GDL" without an account (G2): the target
-- of an `operator` link that names a row.
insert into public.operators (id, company_id, business_unit_id, full_name)
values ('f2400000-0000-4000-8000-0000000000a1', tests.val('carrier_company'), tests.val('corredor_unit'), 'Ulises Sin Cuenta');
insert into tests.vals values ('corredor_operator_without_account', 'f2400000-0000-4000-8000-0000000000a1');
-- A provisioning ticket of redeem-invitation (G2): service role only.
insert into public.operator_provisioning_tickets (email, nonce_hash, expires_at)
values ('528119990002@tel.transport.invalid', extensions.digest(repeat('n', 64), 'sha256'), now() + interval '5 minutes');
insert into public.push_tokens (user_id, token, platform)
values ('5eed0001-0000-4000-8000-000000000008', 'ExponentPushToken[b24SeedDeviceToken]', 'android');
insert into public.web_push_subscriptions (user_id, session_id, endpoint, p256dh, auth_secret)
values ('5eed0001-0000-4000-8000-000000000008', gen_random_uuid(), 'https://fcm.googleapis.com/fcm/send/b24SeedBrowser',
        'B' || repeat('A', 86), repeat('A', 22));
insert into public.route_distance_cache (origin_lat, origin_lng, destination_lat, destination_lng, distance_km, duration_minutes)
values (25.69, -100.32, 20.66, -103.35, 820, 540);
insert into storage.objects (bucket_id, name, owner_id, metadata) values
  ('documents', tests.val('carrier_company') || '/company/' || tests.val('carrier_company')
                || '/a2400000-0000-4000-8000-000000000001.pdf',
   '5eed0001-0000-4000-8000-000000000005', '{"mimetype": "application/pdf", "size": 2048}'),
  ('evidence', tests.val('trip') || '/delivery/a2400000-0000-4000-8000-000000000002.jpg',
   '5eed0001-0000-4000-8000-000000000008', '{"mimetype": "image/jpeg", "size": 2048}'),
  ('trip-documents', tests.val('trip') || '/a2400000-0000-4000-8000-000000000003.pdf',
   '5eed0001-0000-4000-8000-000000000005', '{"mimetype": "application/pdf", "size": 2048}'),
  ('chat', tests.val('trip_conversation') || '/a2400000-0000-4000-8000-000000000004.jpg',
   '5eed0001-0000-4000-8000-000000000002', '{"mimetype": "image/jpeg", "size": 2048}'),
  ('chat', tests.val('internal_conversation') || '/a2400000-0000-4000-8000-000000000005.jpg',
   '5eed0001-0000-4000-8000-000000000008', '{"mimetype": "image/jpeg", "size": 2048}');
insert into public.trip_evidence (trip_id, stage, storage_path, sha256, captured_at, uploaded_by)
values (tests.val('trip'), 'delivery', tests.val('trip') || '/delivery/a2400000-0000-4000-8000-000000000002.jpg',
        repeat('ab', 32), now(), '5eed0001-0000-4000-8000-000000000008');
insert into public.trip_documents (trip_id, kind, storage_path, file_name, uploaded_by)
values (tests.val('trip'), 'carta_porte', tests.val('trip') || '/a2400000-0000-4000-8000-000000000003.pdf',
        'carta-porte.pdf', '5eed0001-0000-4000-8000-000000000005');
-- G6: a provider decision of the seed's pair and a view of a shared document
-- (the seed's open trips already share the carrier's documents).
insert into public.provider_approvals (shipper_company_id, carrier_company_id, status, decided_by)
values (tests.val('shipper_company'), tests.val('carrier_company'), 'approved', '5eed0001-0000-4000-8000-000000000002');
insert into public.provider_approval_events (shipper_company_id, carrier_company_id, status, decided_by)
values (tests.val('shipper_company'), tests.val('carrier_company'), 'approved', '5eed0001-0000-4000-8000-000000000002');
insert into tests.vals
select 'share', id from public.document_shares where trip_id = tests.val('trip') and revoked_at is null order by id limit 1;
insert into public.document_share_views (share_id, viewer_id)
values (tests.val('share'), '5eed0001-0000-4000-8000-000000000002');
-- G5: a released unit of T1 (released, so it blocks nothing the matrix calls).
insert into public.vehicle_release_tasks (
  id, company_id, vehicle_id, business_unit_id, trip_id, status, released_at, released_location, released_city,
  released_state, released_available_from
)
select 'e2400000-0000-4000-8000-000000000002', v.company_id, v.id, v.business_unit_id, tests.val('trip'), 'released',
       now(), extensions.st_setsrid(extensions.st_makepoint(-103.35, 20.66), 4326)::extensions.geography,
       'Guadalajara', 'Jalisco', now()
from public.vehicles v where v.id = tests.val('vehicle');
insert into tests.vals values ('release_task', 'e2400000-0000-4000-8000-000000000002');
insert into public.rate_limit_counters (bucket, subject, window_start, hits)
values ('recommendations', '5eed0001-0000-4000-8000-000000000005', now(), 1);
-- R5: a locked account (the failures of a seed user, as the hook leaves them).
insert into public.auth_attempt_lockouts (user_id, kind, failed_count, locked_until)
values ('5eed0001-0000-4000-8000-000000000005', 'password', 0, now() + interval '15 minutes');
insert into public.product_events (name, user_id, user_role, company_id, properties)
values ('recommendations_viewed', '5eed0001-0000-4000-8000-000000000005', 'manager', tests.val('carrier_company'),
        '{"recommendations": 3}');
-- P1/P2: a change request of Ana (Aceros del Norte), listed as a pipeline
-- client, with its first step; nobody else may read them.
insert into public.pipeline_clients (user_id, name, email)
values ('5eed0001-0000-4000-8000-000000000002', 'Ana Garza', 'ana.garza@demo.test');
insert into public.pipeline_requests (id, submitted_by, description, priority)
values ('f2400000-0000-4000-8000-000000000010', '5eed0001-0000-4000-8000-000000000002',
        'Agregar un filtro por fecha en la lista de cargas', 'medium');
insert into public.pipeline_steps (request_id, agent, action)
values ('f2400000-0000-4000-8000-000000000010', 'orchestrator', 'received');
-- P5: the planner job's stored result for that request; only the agents read it.
insert into public.pipeline_job_results (result_key, request_id, agent, response)
values ('f2400000-0000-4000-8000-000000000011', 'f2400000-0000-4000-8000-000000000010',
        'planner', '{"success": true}');
-- A tracking link of Aceros del Norte on T1 (G7). Only the hash of the token is
-- stored; the outsiders below try to revoke it and to open links by token.
insert into public.share_links (id, kind, company_id, trip_id, token_hash, created_by, expires_at)
values ('f2400000-0000-4000-8000-000000000002', 'trip_tracking_public', tests.val('shipper_company'), tests.val('trip'),
        sha256(convert_to('B24SHARETOKEN', 'UTF8')), '5eed0001-0000-4000-8000-000000000002', now() + interval '1 day');
insert into tests.vals values ('share_link', 'f2400000-0000-4000-8000-000000000002');
-- H4: a road preference of the carrier and a risk on a pilot segment (the
-- migration seeds no risks: none has a public source yet).
insert into tests.vals select 'road_segment', id from public.road_segments where code = 'SLP-LAG';
insert into tests.vals select 'road_corridor', id from public.road_corridors where code = 'MTY-GDL-SLP';
insert into public.carrier_road_preferences (company_id, segment_id, preference)
values (tests.val('carrier_company'), tests.val('road_segment'), 'avoid');
insert into public.road_segment_risks (id, segment_id, level, from_hour, to_hour, description, source, observed_on)
values ('e2400000-0000-4000-8000-000000000003', tests.val('road_segment'), 'medium', 22, 6, 'Prueba', 'Prueba',
        current_date);
insert into tests.vals values ('road_risk', 'e2400000-0000-4000-8000-000000000003');
-- T1 (D31-E1): the assigned route of the seed's trip, as assign_trip stores
-- it (the seed inserts its trips directly, so none has one).
insert into public.trip_routes (trip_id, corridor_id, catalog_corridor_id, corridor_code, corridor_name, reversed,
                                distance_km, toll_class, tolls_cents, tolls_missing, segments)
select tests.val('trip'), c.id, c.id, c.code, c.name, false, 971, 'c5', 74800, true,
       '[{"id": "e2400000-0000-4000-8000-000000000005", "code": "B24", "name": "Prueba"}]'::jsonb
from public.road_corridors c where c.id = tests.val('road_corridor');
-- T5 (D31-E2): an episode off the route of the seed's trip, and the
-- detection's state (internal), as the trigger writes them.
insert into public.trip_route_deviations (trip_id, started_at, max_distance_m, last_distance_m, last_lat, last_lng,
                                          last_recorded_at, threshold_m, path_source)
values (tests.val('trip'), now() - interval '10 minutes', 8000, 7000, 24.2, -100.92, now(), 5000, 'road');
insert into public.trip_route_watch (trip_id, last_recorded_at, out_streak, out_since, out_max_m,
                                     deviation_id)
select tests.val('trip'), now(), 2, now() - interval '10 minutes', 8000, d.id
from public.trip_route_deviations d where d.trip_id = tests.val('trip');
insert into public.route_path_cache (cache_key, polyline, provider) values (repeat('c', 64), '_p~iF~ps|U', 'google');
-- A Stripe event applied to the seed's carrier (H3): admins only.
insert into public.billing_events (stripe_event_id, type, company_id, processed_at)
values ('evt_b24fixture', 'customer.subscription.updated', tests.val('carrier_company'), now());
-- I1: the seed's trip was reminded of its cargo insurance.
insert into public.cargo_insurance_reminders (trip_id) values (tests.val('trip'));
-- I5: both CFDI of the seed's trip and their files (Fulmis' to the client,
-- the carrier's to Fulmis); each side reads only its own direction.
insert into public.freight_invoices (
  trip_id, direction, cfdi_uuid, issuer_rfc, receiver_rfc, total_cents, currency, issued_at, validation,
  xml_path, pdf_path
)
select tests.val('trip'), d.direction::public.freight_invoice_direction, d.cfdi_uuid, d.issuer, d.receiver,
       d.total, 'MXN', now(), 'unvalidated',
       tests.val('trip') || '/' || d.direction || '/' || d.object || '.xml',
       tests.val('trip') || '/' || d.direction || '/' || d.object || '.pdf'
from (values
  ('fulmis_to_client', 'a2400000-0000-4000-8000-0000000000c1'::uuid, 'FUL201015AB1', 'ADN150301KQ7', 4200000::bigint,
   'a2400000-0000-4000-8000-0000000000c2'),
  ('carrier_to_fulmis', 'a2400000-0000-4000-8000-0000000000c3'::uuid, 'TRN120210LP4', 'FUL201015AB1', 4074000::bigint,
   'a2400000-0000-4000-8000-0000000000c4')
) as d(direction, cfdi_uuid, issuer, receiver, total, object);
insert into storage.objects (bucket_id, name, owner_id, metadata)
select 'invoices', f.path, null, '{"mimetype": "application/xml", "size": 2048}'
from public.freight_invoices i
cross join lateral (values (i.xml_path), (i.pdf_path)) as f(path)
where i.trip_id = tests.val('trip');

-- N2: the private text of the trip's load and the confirmation of its coverage.
insert into public.load_private_details (load_id, requirements_text, manager_notes, declared_value_cents)
select load_id, 'Requisitos', 'Notas para el gerente', 100000 from public.trips where id = tests.val('trip')
on conflict (load_id) do update set manager_notes = excluded.manager_notes;
-- N10: a correction of that load, with the price it withdrew.
insert into public.load_changes (load_id, revision, load_status_before, quote_status_before, changes, price_withdrawn,
  client_price_before_cents, carrier_price_before_cents)
select load_id, 2, 'published', 'approved', '[{"field": "weight_kg", "from": 1000, "to": 2000, "review": true}]', true,
       4200000, 4074000
from public.trips where id = tests.val('trip');
-- Ratings (N7) of the seed's closed trip of Aceros del Norte, Andrea and Pedro, and a pause already lifted.
insert into public.trip_ratings (trip_id, subject, stars, rater_id, shipper_company_id, carrier_company_id, coordinator_id, operator_id)
select t.id, x.subject, 4, x.rater, t.shipper_company_id, t.carrier_company_id, x.coordinator, x.operator
from public.trips t
cross join (values
  ('carrier'::public.rating_subject, '5eed0001-0000-4000-8000-000000000002'::uuid, null::uuid, null::uuid),
  ('coordinator', '5eed0001-0000-4000-8000-000000000005', '5eed0001-0000-4000-8000-000000000011', null),
  ('operator', '5eed0001-0000-4000-8000-000000000011', null, '5eed0003-0000-4000-8000-000000000001')
) as x(subject, rater, coordinator, operator)
where t.id = '5eed0008-0000-4000-8000-000000000003';
insert into public.carrier_publishing_holds (company_id, reason, lifted_at)
values (tests.val('carrier_company'), 'Prueba de la matriz', now());
insert into public.trip_coverage_confirmations (trip_id, trip_document_id, confirmed_by)
select trip_id, id, '5eed0001-0000-4000-8000-000000000015' from public.trip_documents
where trip_id = tests.val('trip') limit 1;

-- ---------------------------------------------------------------------------
-- Ownership: when a row belongs to company $1 / user $2 (evaluated as the
-- database owner, so the joins do not depend on the caller's RLS).
-- ---------------------------------------------------------------------------
create table tests.ownership (tbl text primary key, owned text not null);
insert into tests.ownership values
  -- Admin only, service role only, or reachable only through RPCs.
  ('public.audit_log', 'false'),
  ('public.document_expiry_notices', 'false'),
  ('public.route_distance_cache', 'false'),
  ('public.rate_limit_counters', 'false'),
  -- R5: failed sign-in attempts, written only by the Auth hooks.
  ('public.auth_attempt_lockouts', 'false'),
  ('public.operator_provisioning_tickets', 'false'),
  ('public.product_events', 'false'),
  -- T5: the detection's per-trip state, written by its trigger only.
  ('public.trip_route_watch', 'false'),
  ('public.route_path_cache', 'false'),
  -- W1 (D58): the lists of the SAT, read by admins only, per company, through
  -- admin_company_sat_listings.
  ('public.sat_list_imports', 'false'),
  ('public.sat_listed_taxpayers', 'false'),
  -- Novedades entered by the team (T6): read only through pipeline_changelog.
  ('public.changelog_entries', 'false'),
  -- Stripe events applied by the webhook (H3): admins only.
  ('public.billing_events', 'false'),
  -- I1: the 24-hour cargo insurance reminders, written only by pg_cron.
  ('public.cargo_insurance_reminders', 'false'),
  -- P5: the pipeline agents' job results, service role only.
  ('public.pipeline_job_results', 'false'),
  -- Freight ledger (I3): admins only; each side reads its own columns
  -- through shipper_freight_ledger and carrier_freight_ledger.
  ('public.freight_ledgers', 'false'),
  ('public.freight_payments', 'false'),
  -- O1: why a payment was taken out; admins only, Logística reads logistics_finance_payments.
  ('public.freight_payment_reversals', 'false'),
  -- Finanzas de Logística (L10, M1b): the principal, the admin and employees with finance.view.
  ('public.finance_expenses', 'false'),
  ('public.finance_fixed_costs', 'false'),
  ('public.finance_budgets', 'false'),
  -- Margen mínimo y aprobaciones (L5): the principal and the admin only.
  ('public.logistics_margin_policy', 'false'),
  ('public.logistics_margin_approvals', 'false'),
  -- L9: the history of the reviews of documents and companies: Logística (the
  -- principal, or an employee with directory.verify) and the admin only.
  ('public.verification_reviews', 'false'),
  -- M3: the checks of the constancias: the admin, and Logística through its RPCs.
  ('public.document_source_checks', 'false'),
  -- Freight invoices (I5): each side only its own direction of its trips.
  ('public.freight_invoices', $$
     exists (select 1 from public.trips x where x.id = t.trip_id
             and ((t.direction = 'fulmis_to_client' and x.shipper_company_id = $1)
                  or (t.direction = 'carrier_to_fulmis' and x.carrier_company_id = $1)))
  $$),
  -- Assigned routes (T1, D31-E1): the carrier side of the trip only, never
  -- its client.
  ('public.trip_routes', 'exists (select 1 from public.trips x where x.id = t.trip_id and x.carrier_company_id = $1)'),
  ('public.trip_route_deviations', 'exists (select 1 from public.trips x where x.id = t.trip_id and x.carrier_company_id = $1)'),
  -- The client's load (N2): closed to every role, read through client_loads,
  -- logistics_load_facts, trip_load_details and logistics_trip_coverage (133_client_load).
  ('public.load_private_details', 'false'),
  ('public.trip_coverage_confirmations', 'false'),
  -- Ratings (N7): the carrier's, its client; the internal ones, the Gerente, and an operator their own.
  ('public.trip_ratings', $$
     case when t.subject = 'carrier' then t.shipper_company_id = $1
     else t.carrier_company_id = $1 and (
       exists (select 1 from public.profiles p where p.id = $2 and p.role = 'manager')
       or exists (select 1 from public.operators o where o.id = t.operator_id and o.profile_id = $2)) end
  $$),
  -- N7: the pauses of a carrier are Logística's, through logistics_carrier_holds.
  ('public.carrier_publishing_holds', 'false'),
  -- Z1: when a badly rated carrier stops by itself, through logistics_hold_policy.
  ('public.carrier_hold_policy', 'false'),
  -- N10: what the client changed carries both prices: Logística's, through logistics_load_changes.
  ('public.load_changes', 'false'),
  -- Brokered loads (I6): the client's price, its shipper only (and admins).
  ('public.load_client_prices', 't.shipper_company_id = $1'),
  -- Catalogs every signed-in user reads.
  ('public.document_requirements', 'true'),
  ('public.trip_evidence_requirements', 'true'),
  ('public.trip_document_requirements', 'true'),
  ('public.license_unit_compatibility', 'true'),
  ('public.axle_configurations', 'true'),
  -- Road catalog (H4): reference data, written only by admins.
  ('public.road_segments', 'true'),
  ('public.road_segment_tolls', 'true'),
  ('public.road_segment_risks', 'true'),
  ('public.road_corridors', 'true'),
  ('public.road_corridor_segments', 'true'),
  -- H3: global settings (no secrets) and the plans on offer.
  ('public.platform_settings', 'true'),
  ('public.subscription_plans', 't.active'),
  -- Company data.
  ('public.companies', 't.id = $1'),
  -- Y2: a teammate's row carries their phone, so only the Gerente reads it (163_teammate_phones).
  ('public.profiles', $$
     t.id = $2 or (t.company_id = $1
       and exists (select 1 from public.profiles p where p.id = $2 and p.role = 'manager'))
  $$),
  ('public.documents', 't.company_id = $1'),
  ('public.vehicles', 't.company_id = $1'),
  ('public.operators', 't.company_id = $1'),
  ('public.operator_invitations', 't.company_id = $1'),
  ('public.invitations', 't.company_id = $1'),
  -- Equipo de Logística (L1): an employee reads only their own row and their
  -- own permissions; the list of keys is for the principal and the admin.
  ('public.logistics_staff', 't.user_id = $2'),
  ('public.logistics_permissions', 't.user_id = $2'),
  ('public.logistics_permission_keys', 'false'),
  -- Equipo del cliente (N8): the team, for whoever administers it, and each one's own row.
  ('public.client_members', 't.company_id = $1 or t.user_id = $2'),
  ('public.client_permissions', $$ t.user_id = $2 or exists (
     select 1 from public.client_members x where x.user_id = t.user_id and x.company_id = $1) $$),
  ('public.client_permission_keys', 'true'),
  -- L3: who is in charge of a brokered load is read by Logística alone, never by the client or the carrier.
  ('public.load_responsibles', 't.responsible_id = $2'),
  ('public.carrier_routes', 't.company_id = $1'),
  ('public.carrier_road_preferences', 't.company_id = $1'),
  -- Waiting times (H5): the trip's shipper and carrier.
  ('public.trip_stop_dwells', 't.shipper_company_id = $1 or t.carrier_company_id = $1'),
  ('public.business_units', 't.company_id = $1'),
  ('public.business_unit_coordinators', 't.company_id = $1'),
  ('public.vehicle_availability', 't.company_id = $1'),
  -- Share links (G7): the company that created them.
  ('public.share_links', 't.company_id = $1'),
  ('public.vehicle_release_tasks', 't.company_id = $1'),
  ('public.company_subscriptions', 't.company_id = $1'),
  -- Marketplace: open loads are visible to approved carriers. A carrier that
  -- negotiated keeps seeing the load unless another carrier won it.
  ('public.loads', $$
     $1 in (t.shipper_company_id, t.carrier_company_id)
     or ((t.carrier_company_id is null or t.carrier_company_id = $1)
         and exists (select 1 from public.negotiations n where n.load_id = t.id and n.carrier_company_id = $1))
     or (t.status in ('published', 'negotiating') and t.archived_at is null
         and exists (select 1 from public.companies c
                     where c.id = $1 and c.type = 'carrier' and c.status = 'approved' and c.archived_at is null))
  $$),
  ('public.negotiations', '$1 in (t.shipper_company_id, t.carrier_company_id)'),
  ('public.offers', '$1 in (t.shipper_company_id, t.carrier_company_id)'),
  ('public.trips', '$1 in (t.shipper_company_id, t.carrier_company_id)'),
  -- The internal chat of a trip (H1, D28) is the carrier's only.
  ('public.conversations', '$1 = t.carrier_company_id or ($1 = t.shipper_company_id and t.kind <> ''trip_internal'')'),
  -- Children of a trip or a conversation: parties of the parent.
  ('public.trip_events', 'exists (select 1 from public.trips x where x.id = t.trip_id and $1 in (x.shipper_company_id, x.carrier_company_id))'),
  ('public.trip_evidence', 'exists (select 1 from public.trips x where x.id = t.trip_id and $1 in (x.shipper_company_id, x.carrier_company_id))'),
  ('public.trip_documents', 'exists (select 1 from public.trips x where x.id = t.trip_id and $1 in (x.shipper_company_id, x.carrier_company_id))'),
  -- G6: the shares of a trip are its parties'; the log of views, the carrier's
  -- (only its manager reads it); the provider decision, the pair's.
  ('public.document_shares', '$1 in (t.shipper_company_id, t.carrier_company_id)'),
  ('public.document_share_views', 'exists (select 1 from public.document_shares x where x.id = t.share_id and x.carrier_company_id = $1)'),
  ('public.provider_approvals', '$1 in (t.shipper_company_id, t.carrier_company_id)'),
  ('public.provider_approval_events', '$1 in (t.shipper_company_id, t.carrier_company_id)'),
  ('public.incidents', 'exists (select 1 from public.trips x where x.id = t.trip_id and $1 in (x.shipper_company_id, x.carrier_company_id))'),
  -- I7 (D40): the return-load check of a trip is the carrier's planning only.
  ('public.trip_backhaul_checks', 'exists (select 1 from public.trips x where x.id = t.trip_id and x.carrier_company_id = $1)'),
  -- The shipper sees the GPS track only while the trip is active.
  ('public.trip_locations', $$
     exists (select 1 from public.trips x where x.id = t.trip_id
             and (x.carrier_company_id = $1 or (x.shipper_company_id = $1 and public.trip_is_active(x.status))))
  $$),
  ('public.messages', $$
     exists (select 1 from public.conversations x where x.id = t.conversation_id
             and ($1 = x.carrier_company_id or ($1 = x.shipper_company_id and x.kind <> 'trip_internal')))
  $$),
  ('public.message_reads', $$
     exists (select 1 from public.conversations x where x.id = t.conversation_id
             and ($1 = x.carrier_company_id or ($1 = x.shipper_company_id and x.kind <> 'trip_internal')))
  $$),
  -- Personal rows.
  ('public.notifications', 't.user_id = $2'),
  -- P1: a pipeline client's own row, requests and their steps.
  ('public.pipeline_clients', 't.user_id = $2'),
  ('public.pipeline_requests', 't.submitted_by = $2'),
  ('public.pipeline_steps', 'exists (select 1 from public.pipeline_requests x where x.id = t.request_id and x.submitted_by = $2)'),
  ('public.push_tokens', 't.user_id = $2'),
  ('public.web_push_subscriptions', 't.user_id = $2'),
  ('public.location_consents', 't.user_id = $2'),
  ('public.terms_acceptances', 't.user_id = $2'),
  -- Files: by the first segment of the path.
  ('storage.objects', $$
     case t.bucket_id
       when 'documents' then split_part(t.name, '/', 1) = $1::text
       when 'evidence' then exists (select 1 from public.trips x where x.id::text = split_part(t.name, '/', 1)
                                    and $1 in (x.shipper_company_id, x.carrier_company_id))
       when 'trip-documents' then exists (select 1 from public.trips x where x.id::text = split_part(t.name, '/', 1)
                                          and $1 in (x.shipper_company_id, x.carrier_company_id))
       when 'chat' then exists (select 1 from public.conversations x where x.id::text = split_part(t.name, '/', 1)
                                and ($1 = x.carrier_company_id
                                     or ($1 = x.shipper_company_id and x.kind <> 'trip_internal')))
       when 'invoices' then exists (select 1 from public.trips x where x.id::text = split_part(t.name, '/', 1)
                                    and ((split_part(t.name, '/', 2) = 'fulmis_to_client' and x.shipper_company_id = $1)
                                         or (split_part(t.name, '/', 2) = 'carrier_to_fulmis' and x.carrier_company_id = $1)))
       else false
     end
  $$);

-- A coordinator (G1a.2): stricter rules over $3, the business units assigned
-- to them. Tables without a rule here keep the company rule (business units,
-- the usual routes, the company's documents and the published loads are
-- shared by the company's staff).
create table tests.unit_ownership (tbl text primary key, owned text not null);
insert into tests.unit_ownership values
  ('public.business_unit_coordinators', 't.profile_id = $2'),
  ('public.vehicles', 't.business_unit_id = any ($3)'),
  ('public.operators', 't.business_unit_id = any ($3)'),
  ('public.operator_invitations', 'exists (select 1 from public.operators o where o.id = t.operator_id and o.business_unit_id = any ($3))'),
  ('public.invitations', 't.kind not in (''coordinator'', ''logistics_employee'', ''client_company'', ''carrier_company'', ''client_employee'') and t.business_unit_ids <@ $3'),
  ('public.vehicle_availability', 'exists (select 1 from public.vehicles v where v.id = t.vehicle_id and v.business_unit_id = any ($3))'),
  ('public.vehicle_release_tasks', 'exists (select 1 from public.vehicles v where v.id = t.vehicle_id and v.business_unit_id = any ($3))'),
  ('public.documents', $$
     t.company_id = $1 and (
       t.owner_type = 'company'
       or exists (select 1 from public.vehicles v where t.owner_type = 'vehicle' and v.id = t.owner_id and v.business_unit_id = any ($3))
       or exists (select 1 from public.operators o where t.owner_type = 'operator' and o.id = t.owner_id and o.business_unit_id = any ($3)))
  $$),
  ('public.loads', $$
     exists (select 1 from public.negotiations n where n.load_id = t.id and n.business_unit_id = any ($3)
             and (t.carrier_company_id is null or t.carrier_company_id = $1))
     or (t.carrier_company_id = $1
         and exists (select 1 from public.trips x where x.load_id = t.id and x.business_unit_id = any ($3)))
     or (t.status in ('published', 'negotiating') and t.archived_at is null
         and exists (select 1 from public.companies c
                     where c.id = $1 and c.type = 'carrier' and c.status = 'approved' and c.archived_at is null))
  $$),
  ('public.negotiations', 't.business_unit_id = any ($3)'),
  ('public.offers', 'exists (select 1 from public.negotiations n where n.id = t.negotiation_id and n.business_unit_id = any ($3))'),
  ('public.trips', 't.business_unit_id = any ($3)'),
  ('public.conversations', 'public.conversation_business_unit_id_as_owner(t.id) = any ($3)'),
  ('public.trip_events', 'exists (select 1 from public.trips x where x.id = t.trip_id and x.business_unit_id = any ($3))'),
  ('public.trip_evidence', 'exists (select 1 from public.trips x where x.id = t.trip_id and x.business_unit_id = any ($3))'),
  ('public.trip_documents', 'exists (select 1 from public.trips x where x.id = t.trip_id and x.business_unit_id = any ($3))'),
  ('public.document_shares', 'exists (select 1 from public.trips x where x.id = t.trip_id and x.business_unit_id = any ($3))'),
  ('public.incidents', 'exists (select 1 from public.trips x where x.id = t.trip_id and x.business_unit_id = any ($3))'),
  ('public.trip_locations', 'exists (select 1 from public.trips x where x.id = t.trip_id and x.business_unit_id = any ($3))'),
  ('public.trip_backhaul_checks', 'exists (select 1 from public.trips x where x.id = t.trip_id and x.business_unit_id = any ($3))'),
  ('public.trip_routes', 'exists (select 1 from public.trips x where x.id = t.trip_id and x.business_unit_id = any ($3))'),
  ('public.trip_route_deviations', 'exists (select 1 from public.trips x where x.id = t.trip_id and x.business_unit_id = any ($3))'),
  -- N7: a coordinator reads their own ratings and those of the operators of their business units.
  ('public.trip_ratings', $$
     t.coordinator_id = $2
     or exists (select 1 from public.operators o where o.id = t.operator_id and o.business_unit_id = any ($3))
  $$),
  -- T1 (D53): Cobranza is the Gerente's. A coordinator reads no invoice, not
  -- even the carrier's own of the trips of their business units.
  ('public.freight_invoices', 'false'),
  ('public.messages', 'public.conversation_business_unit_id_as_owner(t.conversation_id) = any ($3)'),
  ('public.message_reads', 'public.conversation_business_unit_id_as_owner(t.conversation_id) = any ($3)'),
  ('storage.objects', $$
     case t.bucket_id
       when 'documents' then split_part(t.name, '/', 1) = $1::text and (
         split_part(t.name, '/', 2) = 'company'
         or exists (select 1 from public.vehicles v where v.id::text = split_part(t.name, '/', 3) and v.business_unit_id = any ($3))
         or exists (select 1 from public.operators o where o.id::text = split_part(t.name, '/', 3) and o.business_unit_id = any ($3)))
       when 'evidence' then exists (select 1 from public.trips x where x.id::text = split_part(t.name, '/', 1)
                                    and x.business_unit_id = any ($3))
       when 'trip-documents' then exists (select 1 from public.trips x where x.id::text = split_part(t.name, '/', 1)
                                          and x.business_unit_id = any ($3))
       when 'chat' then public.conversation_business_unit_id_as_owner(split_part(t.name, '/', 1)::uuid) = any ($3)
       when 'invoices' then split_part(t.name, '/', 2) = 'carrier_to_fulmis'
                            and exists (select 1 from public.trips x where x.id::text = split_part(t.name, '/', 1)
                                        and x.business_unit_id = any ($3))
       else false
     end
  $$);

-- Logística (W2, D39-E1): what is brokered, whoever its parties are. Tables
-- without a rule here keep the one above, which gives an account without a
-- company its own rows and the catalogs.
create table tests.logistics_ownership (tbl text primary key, owned text not null);
insert into tests.logistics_ownership values
  ('public.loads', 't.brokered'),
  ('public.load_client_prices', 'true'),
  -- L10: Finanzas is the principal's (and the admin's).
  ('public.finance_expenses', 'true'),
  ('public.finance_fixed_costs', 'true'),
  ('public.finance_budgets', 'true'),
  -- L5: the minimum margin and the requests of approval are the principal's.
  ('public.logistics_margin_policy', 'true'),
  ('public.logistics_margin_approvals', 'true'),
  ('public.verification_reviews', 'true'),
  -- L1: the principal runs the team: its staff, permissions and the links of employees.
  ('public.logistics_staff', 'true'),
  ('public.logistics_permissions', 'true'),
  ('public.logistics_permission_keys', 'true'),
  ('public.load_responsibles', 'true'),
  -- N7: the ratings of the carriers, never the internal ones.
  ('public.trip_ratings', 't.subject = ''carrier'''),
  ('public.invitations', 't.kind = ''logistics_employee'''),
  ('public.negotiations', 'exists (select 1 from public.loads l where l.id = t.load_id and l.brokered)'),
  ('public.offers', 'exists (select 1 from public.loads l where l.id = t.load_id and l.brokered)'),
  ('public.trips', 'exists (select 1 from public.loads l where l.id = t.load_id and l.brokered)'),
  -- L7: what a brokered trip holds, and the chat of the contracted trip (never a negotiation nor the carrier's).
  ('public.trip_events', 'exists (select 1 from public.trips x join public.loads l on l.id = x.load_id where x.id = t.trip_id and l.brokered)'),
  ('public.trip_evidence', 'exists (select 1 from public.trips x join public.loads l on l.id = x.load_id where x.id = t.trip_id and l.brokered)'),
  ('public.trip_documents', 'exists (select 1 from public.trips x join public.loads l on l.id = x.load_id where x.id = t.trip_id and l.brokered)'),
  ('public.incidents', 'exists (select 1 from public.trips x join public.loads l on l.id = x.load_id where x.id = t.trip_id and l.brokered)'),
  ('public.trip_locations', 'exists (select 1 from public.trips x join public.loads l on l.id = x.load_id where x.id = t.trip_id and l.brokered)'),
  ('public.conversations', 't.kind = ''trip'' and exists (select 1 from public.loads l where l.id = t.load_id and l.brokered)'),
  ('public.messages', 'exists (select 1 from public.conversations x join public.loads l on l.id = x.load_id
                        where x.id = t.conversation_id and x.kind = ''trip'' and l.brokered)'),
  ('public.message_reads', 'exists (select 1 from public.conversations x join public.loads l on l.id = x.load_id
                        where x.id = t.conversation_id and x.kind = ''trip'' and l.brokered)'),
  ('storage.objects', $$
     case t.bucket_id
       -- L9: the files of the documents are the reviewers' (the principal, or directory.verify).
       when 'documents' then true
       when 'evidence' then exists (select 1 from public.trips x join public.loads l on l.id = x.load_id
                                    where x.id::text = split_part(t.name, '/', 1) and l.brokered)
       when 'trip-documents' then exists (select 1 from public.trips x join public.loads l on l.id = x.load_id
                                          where x.id::text = split_part(t.name, '/', 1) and l.brokered)
       when 'chat' then exists (select 1 from public.conversations x join public.loads l on l.id = x.load_id
                                where x.id::text = split_part(t.name, '/', 1) and x.kind = 'trip' and l.brokered)
       else false
     end
  $$);

-- The business unit of a conversation, read as the database owner (the
-- client helper answers only to the conversation's carrier staff).
create function public.conversation_business_unit_id_as_owner(p_conversation_id uuid)
returns uuid
language sql
stable
as $$
  select coalesce(n.business_unit_id, x.business_unit_id)
  from public.conversations c
  left join public.negotiations n on n.id = c.negotiation_id
  left join public.trips x on x.id = c.trip_id
  where c.id = p_conversation_id;
$$;

select set_eq(
  $$ select tbl from tests.ownership where tbl like 'public.%' $$,
  $$ select 'public.' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relname <> 'spatial_ref_sys' $$,
  'every table in public has an ownership rule in the matrix'
);

create function tests.empty_tables()
returns setof text
language plpgsql
as $$
declare
  v_tbl text;
  v_any boolean;
begin
  for v_tbl in select tbl from tests.ownership order by tbl loop
    execute format('select exists (select 1 from %s)', v_tbl) into v_any;
    if not v_any then
      return next v_tbl;
    end if;
  end loop;
end;
$$;

select is_empty($$ select * from tests.empty_tables() $$, 'every table of the matrix has rows to leak');

-- ---------------------------------------------------------------------------
-- Read and update matrix
-- ---------------------------------------------------------------------------

-- Acts as p_uid (role authenticated, or anon when p_uid is null).
create function tests.act_as(p_uid uuid)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claims',
    case when p_uid is null then '{"role": "anon"}'
         else json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal2')::text end, true);
  execute case when p_uid is null then 'set local role anon' else 'set local role authenticated' end;
end;
$$;

-- Primary key of a table as a text expression over alias t: the identity of
-- a row both for the caller (who may only read some columns) and the owner.
create function tests.row_key(p_tbl text)
returns text
language sql
stable
as $$
  select 'row(' || string_agg(format('t.%I', a.attname), ', ' order by k.ord) || ')::text'
  from pg_index i
  cross join lateral unnest(i.indkey) with ordinality as k(attnum, ord)
  join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
  where i.indrelid = p_tbl::regclass and i.indisprimary;
$$;

select is_empty(
  $$ select tbl from tests.ownership where tests.row_key(tbl) is null $$,
  'every table of the matrix has a primary key to identify rows'
);

-- Rows (by key) that do not belong to p_uid, as "table: n rows".
create function tests.foreign_rows(p_uid uuid, p_tbl text, p_keys text[])
returns text
language plpgsql
as $$
declare
  v_coordinator boolean := exists (select 1 from public.profiles where id = p_uid and role = 'coordinator');
  v_logistics boolean := exists (select 1 from public.profiles where id = p_uid and role = 'logistics');
  v_owned text := coalesce(
    (select owned from tests.unit_ownership where tbl = p_tbl and v_coordinator),
    (select owned from tests.logistics_ownership where tbl = p_tbl and v_logistics),
    (select owned from tests.ownership where tbl = p_tbl)
  );
  v_company uuid := (select company_id from public.profiles where id = p_uid);
  v_units uuid[] := (
    select coalesce(array_agg(bc.business_unit_id), '{}')
    from public.business_unit_coordinators bc
    join public.business_units b on b.id = bc.business_unit_id and b.archived_at is null
    where bc.profile_id = p_uid
  );
  v_count bigint;
begin
  execute format('select count(*) from %s t where %s = any ($4) and not coalesce((%s), false)',
                 p_tbl, tests.row_key(p_tbl), v_owned)
  into v_count using v_company, p_uid, v_units, p_keys;
  return case when v_count > 0 then format('%s: %s rows', p_tbl, v_count) end;
end;
$$;

create function tests.read_leaks(p_uid uuid)
returns setof text
language plpgsql
as $$
declare
  v_tbl text;
  v_keys text[];
  v_leak text;
begin
  for v_tbl in select tbl from tests.ownership order by tbl loop
    v_keys := null;
    -- Without any privilege the table is closed; otherwise every error counts.
    if has_any_column_privilege(case when p_uid is null then 'anon' else 'authenticated' end, v_tbl, 'select') then
      perform tests.act_as(p_uid);
      execute format('select array_agg(%s) from %s t', tests.row_key(v_tbl), v_tbl) into v_keys;
      reset role;
    end if;
    v_leak := tests.foreign_rows(p_uid, v_tbl, v_keys);
    if v_leak is not null then
      return next v_leak;
    end if;
  end loop;
end;
$$;

-- Each update is rolled back (the block raises after counting).
create function tests.update_leaks(p_uid uuid)
returns setof text
language plpgsql
as $$
declare
  r record;
  v_keys text[];
  v_leak text;
begin
  for r in
    select 'public.' || table_name as tbl, min(column_name::text) as col
    from information_schema.column_privileges
    where table_schema = 'public' and grantee = 'authenticated' and privilege_type = 'UPDATE'
    group by table_name order by table_name
  loop
    v_leak := null;
    begin
      perform tests.act_as(p_uid);
      execute format('with u as (update %s t set %I = t.%I returning %s as k) select array_agg(k) from u',
                     r.tbl, r.col, r.col, tests.row_key(r.tbl))
      into v_keys;
      reset role;
      v_leak := tests.foreign_rows(p_uid, r.tbl, v_keys);
      raise exception 'b24_rollback';
    exception
      when insufficient_privilege then
        v_leak := null;
      when others then
        if sqlerrm <> 'b24_rollback' then
          raise;
        end if;
    end;
    reset role;
    if v_leak is not null then
      return next v_leak;
    end if;
  end loop;
end;
$$;

create table tests.personas (uid uuid, label text);
insert into tests.personas
select p.id, p.role || ' ' || coalesce(u.email, '')
from public.profiles p join auth.users u on u.id = p.id
where p.role <> 'admin';

select is_empty(
  format($$ select * from tests.read_leaks(%L) $$, uid),
  'read: ' || label || ' only sees rows of their company (a coordinator, of their business units)'
)
from tests.personas order by uid;

select is_empty($$ select * from tests.read_leaks(null) $$, 'read: anon sees nothing');

select is_empty(
  $$ select p.label || ' -> ' || l from tests.personas p cross join lateral tests.update_leaks(p.uid) l $$,
  'update: no user updates rows of another company'
);

-- ---------------------------------------------------------------------------
-- RPC matrix: the outsiders on the seed's rows
-- ---------------------------------------------------------------------------
create table tests.rpc_calls (fn text, call text);
insert into tests.rpc_calls values
  ('submit_document', $$ public.submit_document((select id from public.document_requirements where owner_type = 'company' limit 1),
       'company', tests.val('carrier_company'),
       tests.val('carrier_company') || '/company/' || tests.val('carrier_company') || '/a2400000-0000-4000-8000-000000000001.pdf',
       'acta.pdf', now() + interval '1 year') $$),
  ('review_document', $$ public.review_document(tests.val('pending_document'), 'approve', null, now() + interval '1 year') $$),
  ('review_company', $$ public.review_company(tests.val('carrier_company'), 'suspend', 'x') $$),
  ('admin_list_users', $$ (select count(*) from public.admin_list_users(null, 50, 0)) $$),
  ('create_invitation', $$ (select count(*) from public.create_invitation('operator', '{}', tests.val('corredor_operator_without_account'))) $$),
  ('create_invitation', $$ (select count(*) from public.create_invitation('coordinator',
       array[tests.val('corredor_unit'), tests.val('regional_unit')])) $$),
  -- S1 (D50-2): with the invitee's name and phone, which only the unit's staff may set.
  ('create_invitation', $$ (select count(*) from public.create_invitation('operator', array[tests.val('corredor_unit')],
       null, 'Operador Invitado', 168, '81 2222 3333')) $$),
  ('create_invitation', $$ (select count(*) from public.create_invitation('operator_access_reset', '{}', tests.val('operator'))) $$),
  ('revoke_invitation', $$ public.revoke_invitation(tests.val('link_invitation')) $$),
  ('attach_ine_qr', $$ public.attach_ine_qr(tests.val('pending_document'), 'https://ine.mx/b24') $$),
  ('attach_csf_qr', $$ public.attach_csf_qr(tests.val('pending_document'), 'https://siat.sat.gob.mx/b24') $$),
  ('admin_company_sat_listings', $$ (select count(*) from public.admin_company_sat_listings(tests.val('carrier_company'))) $$),
  ('accept_coordinator_invitation', $$ public.accept_coordinator_invitation(rpad('b24coordinatorlink', 43, '0')) $$),
  ('rename_business_unit', $$ public.rename_business_unit(tests.val('corredor_unit'), 'Ajena') $$),
  ('archive_business_unit', $$ public.archive_business_unit(tests.val('regional_unit')) $$),
  ('set_coordinator_units', $$ public.set_coordinator_units('5eed0001-0000-4000-8000-000000000011',
       array[tests.val('regional_unit')]) $$),
  ('remove_company_member', $$ public.remove_company_member('5eed0001-0000-4000-8000-000000000011') $$),
  ('move_vehicle_to_unit', $$ public.move_vehicle_to_unit(tests.val('vehicle'), tests.val('regional_unit')) $$),
  ('move_operator_to_unit', $$ public.move_operator_to_unit(tests.val('operator_without_account'),
       tests.val('regional_unit')) $$),
  ('set_vehicle_availability', $$ public.set_vehicle_availability(tests.val('vehicle'), now() + interval '1 hour',
       25.69, -100.32, 'Monterrey', 'Nuevo León') $$),
  ('clear_vehicle_availability', $$ public.clear_vehicle_availability(tests.val('vehicle')) $$),
  ('update_load', $$ public.update_load(tests.val('draft_load'), '{"description": "Cambiada"}') $$),
  ('publish_load', $$ public.publish_load(tests.val('draft_load')) $$),
  ('cancel_load', $$ public.cancel_load(tests.val('open_load'), 'x') $$),
  ('make_offer', $$ public.make_offer(tests.val('contracted_load'), 3000000, null, null) $$),
  ('counter_offer', $$ public.counter_offer(tests.val('pending_offer'), 3100000, null, null) $$),
  ('reject_offer', $$ public.reject_offer(tests.val('pending_offer'), 'x') $$),
  ('withdraw_offer', $$ public.withdraw_offer(tests.val('pending_offer')) $$),
  ('accept_offer', $$ public.accept_offer(tests.val('pending_offer')) $$),
  ('admin_create_offer', $$ public.admin_create_offer(tests.val('open_load'), 'c2400000-0000-4000-8000-000000000002',
       3000000, null, null, true) $$),
  ('admin_accept_offer', $$ public.admin_accept_offer(tests.val('pending_offer')) $$),
  ('load_negotiation_carriers', $$ (select count(*) from public.load_negotiation_carriers(tests.val('negotiating_load'))) $$),
  ('load_offer_vehicles', $$ (select count(*) from public.load_offer_vehicles(tests.val('negotiating_load'))) $$),
  ('match_candidates', $$ (select count(*) from public.match_candidates(tests.val('vehicle'), null, 500, 50)) $$),
  ('match_candidates', $$ (select count(*) from public.match_candidates(null, tests.val('availability'), 500, 50)) $$),
  ('assign_trip', $$ public.assign_trip(tests.val('trip'), tests.val('vehicle'), tests.val('operator')) $$),
  ('record_trip_event', $$ public.record_trip_event(tests.val('trip'), 'unloading_finished', now(), 20.66, -103.35,
       10, null, null, null, null) $$),
  ('set_estimated_unload_end', $$ public.set_estimated_unload_end(tests.val('trip'), now() + interval '2 hours', now(), null) $$),
  ('record_trip_locations', $$ public.record_trip_locations(tests.val('trip'),
       jsonb_build_array(jsonb_build_object('recordedAt', now(), 'lat', 20.66, 'lng', -103.35))) $$),
  ('add_trip_evidence', $$ public.add_trip_evidence(tests.val('trip'), 'delivery',
       tests.val('trip') || '/delivery/a2400000-0000-4000-8000-000000000002.jpg', repeat('cd', 32), now(), null, null, null) $$),
  ('confirm_delivery', $$ public.confirm_delivery(tests.val('trip'), 'Recibió Juan') $$),
  ('cancel_trip', $$ public.cancel_trip(tests.val('trip'), 'x') $$),
  ('cancel_trip', $$ public.cancel_trip(tests.val('trip'), 'mechanical_failure', null) $$),
  ('vehicle_release_context', $$ (select count(*) from public.vehicle_release_context(tests.val('release_task'))) $$),
  ('release_vehicle', $$ public.release_vehicle(tests.val('release_task'), now(), 20.66, -103.35, 'Guadalajara',
       'Jalisco', null) $$),
  ('report_incident', $$ public.report_incident(tests.val('trip'), 'delay', 'x', now(), null, null) $$),
  ('resolve_incident', $$ public.resolve_incident(tests.val('incident'), 'x') $$),
  ('trip_point_locations', $$ (select count(*) from public.trip_point_locations(tests.val('trip'))) $$),
  ('add_trip_document', $$ public.add_trip_document(tests.val('trip'), 'carta_porte',
       tests.val('trip') || '/a2400000-0000-4000-8000-000000000003.pdf', 'carta.pdf') $$),
  ('shipper_trip_parties', $$ (select count(*) from public.shipper_trip_parties(array[tests.val('trip')])) $$),
  ('client_assigned_truck', $$ (select count(*) from public.client_assigned_truck(tests.val('trip'))) $$),
  ('trip_shared_documents', $$ (select count(*) from public.trip_shared_documents(tests.val('trip'))) $$),
  ('revoke_document_share', $$ public.revoke_document_share(tests.val('share')) $$),
  ('set_provider_status', $$ public.set_provider_status(tests.val('carrier_company'), 'revoked', null) $$),
  ('send_message', $$ public.send_message(tests.val('trip_conversation'), 'hola', '[]', null) $$),
  ('send_message', $$ public.send_message(tests.val('negotiation_conversation'), 'hola', '[]', null) $$),
  ('mark_conversation_read', $$ public.mark_conversation_read(tests.val('trip_conversation'), null) $$),
  ('is_conversation_participant', $$ public.is_conversation_participant(tests.val('trip_conversation')) $$),
  -- H1: the carrier's internal chat of T1.
  ('send_message', $$ public.send_message(tests.val('internal_conversation'), 'hola', '[]', null) $$),
  ('mark_conversation_read', $$ public.mark_conversation_read(tests.val('internal_conversation'), null) $$),
  ('is_conversation_participant', $$ public.is_conversation_participant(tests.val('internal_conversation')) $$),
  ('unregister_web_push_subscription', $$ public.unregister_web_push_subscription('https://fcm.googleapis.com/fcm/send/b24SeedBrowser', repeat('B', 22)) $$),
  ('unregister_push_token', $$ public.unregister_push_token('ExponentPushToken[b24SeedDeviceToken]') $$),
  ('mark_notifications_read', $$ public.mark_notifications_read(array(select id from tests.foreign_notifications)) $$),
  -- Share links (G7): a load the outsiders do not see (contracted), the
  -- seed's trip, the fixture link and tokens that match nothing.
  ('create_share_link', $$ (select count(*) from public.create_share_link('load_internal', tests.val('contracted_load'), null, null)) $$),
  ('create_share_link', $$ (select count(*) from public.create_share_link('load_public', tests.val('open_load'), null, null)) $$),
  ('create_share_link', $$ (select count(*) from public.create_share_link('trip_tracking_public', null, tests.val('trip'), null)) $$),
  ('revoke_share_link', $$ public.revoke_share_link(tests.val('share_link')) $$),
  ('open_internal_share', $$ public.open_internal_share('B24SHARETOKEN') $$),
  ('public_shared_load', $$ public.public_shared_load('B24SHARETOKEN') $$),
  ('public_shared_trip', $$ public.public_shared_trip('B24SHARETOKEN') $$),
  -- Trip link of the operator (H2): the seed's trip and a token that matches nothing.
  ('create_trip_operator_link', $$ (select count(*) from public.create_trip_operator_link(tests.val('trip'))) $$),
  ('open_trip_operator_link', $$ public.open_trip_operator_link('B24SHARETOKEN') $$),
  -- Road catalog (H4): admins only.
  ('admin_upsert_road_segment', $$ public.admin_upsert_road_segment('SLP-LAG', 'Ajeno', 'San Luis Potosí', 'San Luis Potosí', 22.1565, -100.9855, 'Lagos de Moreno', 'Jalisco', 21.3564, -101.9356, 172, true, 'x', current_date, 'verified', tests.val('road_segment'), null, null, null) $$),
  ('admin_set_segment_toll', $$ public.admin_set_segment_toll(tests.val('road_segment'), 'c5', 'x', current_date, 'verified', 1, null) $$),
  ('admin_upsert_segment_risk', $$ public.admin_upsert_segment_risk(tests.val('road_segment'), 'high', 0::smallint, 24::smallint, 'x', 'x', current_date, 'verified', tests.val('road_risk'), null, true) $$),
  ('admin_upsert_corridor', $$ public.admin_upsert_corridor('MTY-GDL-SLP', 'Ajeno', 'Monterrey', 'Nuevo León', 25.6866, -100.3161, 60, 'Guadalajara', 'Jalisco', 20.6597, -103.3496, 60, true, array[tests.val('road_segment')], tests.val('road_corridor'), true) $$),
  -- Subscription (H3): another company's state, and the admin RPCs.
  ('company_billing_state', $$ (select count(*) from public.company_billing_state(tests.val('carrier_company'))) $$),
  ('admin_set_platform_setting', $$ public.admin_set_platform_setting('billing.pilot_mode', 'false') $$),
  ('admin_update_subscription_plan', $$ public.admin_update_subscription_plan(
       (select id from public.subscription_plans where code = 'fleet_monthly'), 'Ajeno', null, 100, null, true) $$),
  -- Estimated end of a trip (H5): whoever sees the trip.
  ('trip_estimated_end', $$ (select count(*) from public.trip_estimated_end(tests.val('trip'))) $$),
  -- I1: the cargo insurance and the checklist of a trip, and the read checks
  -- of its documents and files: whoever sees the trip, false otherwise.
  ('trip_cargo_insurance', $$ (select count(*) from public.trip_cargo_insurance(tests.val('trip'))) $$),
  ('trip_checklist', $$ (select count(*) from public.trip_checklist(tests.val('trip'))) $$),
  -- The client's load (N2, 133_client_load): what the contracted company reads, and the coverage of Logística.
  ('trip_load_details', $$ (select count(*) from public.trip_load_details(tests.val('trip'))) $$),
  ('logistics_trip_coverage', $$ (select count(*) from public.logistics_trip_coverage(tests.val('trip'))) $$),
  -- N7 (137_ratings): the ratings of a closed trip of others, and the publishing pause.
  ('trip_rating_options', $$ (select count(*) from public.trip_rating_options('5eed0008-0000-4000-8000-000000000003')) $$),
  ('rate_trip', $$ public.rate_trip('5eed0008-0000-4000-8000-000000000005', 'carrier', tests.val('carrier_company'), 1) $$),
  ('logistics_carrier_holds', $$ (select count(*) from public.logistics_carrier_holds(tests.val('carrier_company'))) $$),
  ('logistics_hold_policy', $$ (select count(*) from public.logistics_hold_policy()) $$),
  ('set_logistics_hold_policy', $$ public.set_logistics_hold_policy(3, 5) $$),
  ('logistics_held_carriers', $$ (select count(*) from public.logistics_held_carriers(array[tests.val('carrier_company')])) $$),
  ('logistics_hold_carrier', $$ public.logistics_hold_carrier(tests.val('carrier_company'), 'Prueba') $$),
  ('logistics_release_carrier', $$ public.logistics_release_carrier(tests.val('carrier_company')) $$),
  ('confirm_trip_coverage', $$ public.confirm_trip_coverage(tests.val('trip'), gen_random_uuid()) $$),
  -- Which carriers a load reaches (N3, 135_load_matching): load 01 is contracted and load 26 brokered.
  ('auth_reached_load_ids', $$ '5eed0005-0000-4000-8000-000000000001' = any (public.auth_reached_load_ids()) $$),
  ('carrier_load_missing_data', $$ (select count(*) from public.carrier_load_missing_data(
       array['5eed0005-0000-4000-8000-000000000001', '5eed0005-0000-4000-8000-000000000026']::uuid[])) $$),
  ('logistics_load_reach', $$ (select count(*) from public.logistics_load_reach('5eed0005-0000-4000-8000-000000000026')) $$),
  -- N11: the units a carrier may name in an offer are its own. Regios negotiates this load; nobody here has a unit.
  ('carrier_offer_units', $$ (select count(*) from public.carrier_offer_units(tests.val('negotiating_load'))) $$),
  -- Y4: nor the units it may assign, on a trip of others.
  ('carrier_trip_refused_units', $$ (select count(*) from public.carrier_trip_refused_units(tests.val('trip'))) $$),
  ('trip_document_readable', $$ public.trip_document_readable(tests.val('trip'), 'carta_porte', null) $$),
  ('trip_document_object_readable', $$ public.trip_document_object_readable(
       tests.val('trip') || '/a2400000-0000-4000-8000-000000000003.pdf', null) $$),
  -- Freight ledger (I3): each side reads its own trips; the admin RPCs.
  ('shipper_freight_ledger', $$ (select count(*) from public.shipper_freight_ledger() where trip_id = tests.val('trip')) $$),
  ('carrier_freight_ledger', $$ (select count(*) from public.carrier_freight_ledger() where trip_id = tests.val('trip')) $$),
  ('admin_freight_ledger', $$ (select count(*) from public.admin_freight_ledger()) $$),
  ('admin_record_freight_payment', $$ public.admin_record_freight_payment(tests.val('trip'), 'client_to_fulmis', 1000,
       current_date, 'B24REF') $$),
  ('admin_set_company_payment_terms', $$ public.admin_set_company_payment_terms(tests.val('shipper_company'), 60) $$),
  ('admin_set_company_commission', $$ public.admin_set_company_commission(tests.val('carrier_company'), 500) $$),
  ('admin_company_commission_bps', $$ public.admin_company_commission_bps(tests.val('carrier_company')) $$),
  ('admin_resolve_freight_review', $$ public.admin_resolve_freight_review(tests.val('trip'), 'x') $$),
  -- Return loads of a trip (I7): the staff of its business unit and admins.
  ('trip_backhaul', $$ (select count(*) from public.trip_backhaul(tests.val('trip'))) $$),
  -- Brokered loads (I6): the seed's load 26 of Aceros del Norte. Its client
  -- approves and reads it, the admins quote and list it; nobody else learns
  -- that it is brokered.
  ('client_loads', $$ (select count(*) from public.client_loads() where id = '5eed0005-0000-4000-8000-000000000026') $$),
  ('load_is_brokered', $$ public.load_is_brokered('5eed0005-0000-4000-8000-000000000026') $$),
  ('approve_brokered_quote', $$ public.approve_brokered_quote('5eed0005-0000-4000-8000-000000000026', 1200000) $$),
  -- N10: its client corrects it; Logística reads what changed.
  ('correct_load', $$ public.correct_load('5eed0005-0000-4000-8000-000000000026', '{}', 1) $$),
  -- Q5: and asks for its quote as urgent.
  ('request_urgent_quote', $$ public.request_urgent_quote('5eed0005-0000-4000-8000-000000000026') $$),
  ('logistics_load_changes', $$ (select count(*) from public.logistics_load_changes('5eed0005-0000-4000-8000-000000000026')) $$),
  ('admin_quote_brokered_load', $$ public.admin_quote_brokered_load('5eed0005-0000-4000-8000-000000000026',
       1200000, 1000000) $$),
  ('admin_brokered_loads', $$ (select count(*) from public.admin_brokered_loads()) $$),
  -- Cargas (L4): the client rejects its own quote; Logística cancels with a reason and reads the
  -- list, the facts and the offers of the brokered loads (103_logistics_loads).
  ('reject_brokered_quote', $$ public.reject_brokered_quote('5eed0005-0000-4000-8000-000000000026', 1200000, 'x') $$),
  ('logistics_cancel_load', $$ public.logistics_cancel_load('5eed0005-0000-4000-8000-000000000026', 'x') $$),
  ('logistics_loads', $$ (select count(*) from public.logistics_loads()) $$),
  ('logistics_load_facts', $$ (select count(*) from public.logistics_load_facts('5eed0005-0000-4000-8000-000000000026')) $$),
  ('logistics_load_offers', $$ (select count(*) from public.logistics_load_offers('5eed0005-0000-4000-8000-000000000026')) $$),
  -- Camiones disponibles (L6): the principal and an employee with loads.view read the free units (104).
  ('logistics_available_trucks', $$ (select count(*) from public.logistics_available_trucks()) $$),
  -- Inicio (L12, 106_logistics_home): the counts and the urgent loads, by key.
  ('logistics_home', $$ (select count(*) from public.logistics_home()) $$),
  ('logistics_home_urgent_loads', $$ (select count(*) from public.logistics_home_urgent_loads(5)) $$),
  -- Margen mínimo y aprobaciones (L5, 107_logistics_margin): an employee with offers.respond
  -- accepts under their minimum; the principal reads and answers the requests and sets the minimum.
  ('logistics_accept_offer', $$ (select count(*) from public.logistics_accept_offer(gen_random_uuid())) $$),
  ('logistics_decide_margin_approval', $$ public.logistics_decide_margin_approval(gen_random_uuid(), true) $$),
  ('logistics_margin_approvals_inbox', $$ (select count(*) from public.logistics_margin_approvals_inbox()) $$),
  ('logistics_load_margin_approvals', $$ (select count(*) from public.logistics_load_margin_approvals('5eed0005-0000-4000-8000-000000000026')) $$),
  ('logistics_min_margin', $$ public.logistics_min_margin() $$),
  ('set_logistics_min_margin', $$ public.set_logistics_min_margin(0) $$),
  -- Logística (W2): a client sends its own draft; only an admin gives the role.
  ('request_brokered_draft', $$ public.request_brokered_draft(tests.val('draft_load'), 1000000) $$),
  ('admin_set_logistics', $$ public.admin_set_logistics('5eed0001-0000-4000-8000-000000000015', false) $$),
  -- Equipo de Logística (L1): the principal runs them; nobody else reaches them
  -- (99_logistics_team). The employee redeems a link with the account that signed up for it.
  ('create_logistics_employee_invitation', $$ (select count(*) from public.create_logistics_employee_invitation('Ajena', 24)) $$),
  ('revoke_logistics_employee_invitation', $$ public.revoke_logistics_employee_invitation(tests.val('logistics_employee_invitation')) $$),
  ('accept_logistics_employee_invitation', $$ public.accept_logistics_employee_invitation(rpad('b24logisticsemployeelink', 43, '0')) $$),
  ('set_logistics_employee_permissions', $$ public.set_logistics_employee_permissions(tests.val('logistics_employee'), array['trips.view']) $$),
  ('set_logistics_employee_limits', $$ public.set_logistics_employee_limits(tests.val('logistics_employee'), 999999, 1) $$),
  ('deactivate_logistics_employee', $$ public.deactivate_logistics_employee(tests.val('logistics_employee')) $$),
  ('reactivate_logistics_employee', $$ public.reactivate_logistics_employee(tests.val('logistics_employee')) $$),
  ('logistics_team', $$ (select count(*) from public.logistics_team()) $$),
  -- Equipo del cliente (N8, 132_client_team): the employee and the link of another client company.
  ('revoke_client_employee_invitation', $$ public.revoke_client_employee_invitation(tests.val('client_employee_invitation')) $$),
  ('accept_client_employee_invitation', $$ public.accept_client_employee_invitation(rpad('b24clientemployeelink', 43, '0')) $$),
  ('set_client_employee_permissions', $$ public.set_client_employee_permissions(tests.val('client_employee'), array['loads.view']) $$),
  ('deactivate_client_employee', $$ public.deactivate_client_employee(tests.val('client_employee')) $$),
  ('reactivate_client_employee', $$ public.reactivate_client_employee(tests.val('client_employee')) $$),
  ('client_pays_trip', $$ public.client_pays_trip(tests.val('trip')) $$),
  -- N9 (136_transfer_admin): the main administrator alone, inside their company; the platform's, never a client's.
  ('transfer_client_administration', $$ public.transfer_client_administration(tests.val('client_employee')) $$),
  ('client_administration', $$ (select count(*) from public.client_administration(
       tests.val('client_employee_company'))) $$),
  ('create_client_recovery_invitation', $$ (select count(*) from public.create_client_recovery_invitation(
       tests.val('client_employee_company'), 'Ajena')) $$),
  ('recover_client_administration', $$ public.recover_client_administration(
       tests.val('client_employee_company'),
       tests.val('client_employee'), tests.val('client_principal'), 'Motivo de la matriz', true, true) $$),
  -- Responsable e historial (L3, 100_logistics_owner_audit): the principal (or an employee with the key)
  -- assigns and lists; only the principal reads an employee's history.
  ('assign_load_responsible', $$ public.assign_load_responsible('5eed0005-0000-4000-8000-000000000026',
       '5eed0001-0000-4000-8000-000000000015') $$),
  ('logistics_assignees', $$ (select count(*) from public.logistics_assignees()) $$),
  ('logistics_employee_activity', $$ (select count(*) from public.logistics_employee_activity(
       tests.val('logistics_employee'))) $$),
  -- Finanzas (L10, 101_logistics_finance; M1b, 138_logistics_finance_access): the principal's, the
  -- admin's, and an employee's with the key; the last ones are the doors of Logística, not the admin's.
  ('logistics_add_expense', $$ public.logistics_add_expense(current_date, 100, 'fuel', 'Ajeno') $$),
  ('logistics_update_expense', $$ public.logistics_update_expense(tests.val('finance_expense'), current_date, 200, 'fuel', 'Ajeno') $$),
  ('logistics_delete_expense', $$ public.logistics_delete_expense(tests.val('finance_expense')) $$),
  ('logistics_add_fixed_cost', $$ public.logistics_add_fixed_cost('Ajeno', 'rent', 100, current_date) $$),
  ('logistics_update_fixed_cost', $$ public.logistics_update_fixed_cost(tests.val('finance_fixed_cost'), 'Ajeno', 'rent', 200, current_date) $$),
  ('logistics_set_budget', $$ public.logistics_set_budget(current_date, 'fuel', 200) $$),
  ('logistics_delete_budget', $$ public.logistics_delete_budget(current_date, 'fuel') $$),
  ('logistics_finance_accrual', $$ (select count(*) from public.logistics_finance_accrual(current_date, current_date)) $$),
  ('logistics_finance_cashflow', $$ (select count(*) from public.logistics_finance_cashflow(current_date, current_date)) $$),
  ('logistics_finance_open_items', $$ (select count(*) from public.logistics_finance_open_items()) $$),
  ('logistics_finance_trip_margins', $$ (select count(*) from public.logistics_finance_trip_margins(current_date - 365, current_date)) $$),
  ('logistics_finance_budget_vs_actual', $$ (select count(*) from public.logistics_finance_budget_vs_actual(current_date)) $$),
  ('logistics_approve_quick_pay', $$ public.logistics_approve_quick_pay(tests.val('trip'), true) $$),
  ('logistics_reject_quick_pay', $$ public.logistics_reject_quick_pay(tests.val('trip'), 'x') $$),
  ('logistics_payment_inbox', $$ (select count(*) from public.logistics_payment_inbox()) $$),
  ('logistics_quick_pay_exposure', $$ (select count(*) from public.logistics_quick_pay_exposure()) $$),
  ('logistics_record_freight_payment', $$ public.logistics_record_freight_payment(tests.val('trip'), 'client_to_fulmis', 1,
       public.freight_today(), 'AJENO1') $$),
  ('reverse_freight_payment', $$ public.reverse_freight_payment(tests.val('payment'), 'Ajeno') $$),
  ('logistics_finance_recordable', $$ (select count(*) from public.logistics_finance_recordable()) $$),
  ('logistics_finance_payments', $$ (select count(*) from public.logistics_finance_payments()) $$),
  ('logistics_finance_trip_options', $$ (select count(*) from public.logistics_finance_trip_options()) $$),
  ('logistics_finance_outcomes', $$ (select count(*) from public.logistics_finance_outcomes(current_date - 365, current_date)) $$),
  -- Viajes de Logística (L7, 102_logistics_trips): the principal and an employee with trips.view read the
  -- trips of a brokered load; cancelling and writing in the chat have their own keys.
  ('logistics_trips', $$ (select count(*) from public.logistics_trips()) $$),
  ('logistics_trip_map', $$ (select count(*) from public.logistics_trip_map()) $$),
  ('logistics_trip_detail', $$ (select count(*) from public.logistics_trip_detail(tests.val('trip'))) $$),
  ('logistics_incidents', $$ (select count(*) from public.logistics_incidents()) $$),
  ('logistics_cancel_trip', $$ public.logistics_cancel_trip(tests.val('trip'), 'other', 'Ajeno') $$),
  ('logistics_post_trip_message', $$ public.logistics_post_trip_message(tests.val('trip'), 'Ajeno') $$),
  ('trip_chat_supervised', $$ public.trip_chat_supervised(tests.val('trip_conversation')) $$),
  -- Directorio (L8, 104_logistics_directory): the principal, or an employee with directory.view.
  ('logistics_directory_list', $$ (select count(*) from public.logistics_directory_list()) $$),
  ('logistics_directory_company', $$ (select public.logistics_directory_company(tests.val('carrier_company')) is not null) $$),
  -- The same file, paged (M2, 111_logistics_directory_pagination): same keys, same callers.
  ('logistics_directory_company_summary', $$ (select public.logistics_directory_company_summary(tests.val('carrier_company')) is not null) $$),
  ('logistics_directory_company_vehicles', $$ (select public.logistics_directory_company_vehicles(tests.val('carrier_company'), 10, 0) is not null) $$),
  ('logistics_directory_company_documents', $$ (select public.logistics_directory_company_documents(tests.val('carrier_company'), 10, 0) is not null) $$),
  -- Verificación e invitaciones del Directorio (L9, 108_logistics_verification): the principal, or an
  -- employee with directory.verify (review, queue, files) or directory.invite (the links of clients
  -- and carriers); a registered company takes its own link.
  ('logistics_verification_queue', $$ (select public.logistics_verification_queue() is not null) $$),
  ('logistics_verification_queue_documents', $$ (select public.logistics_verification_queue_documents(10, 0) is not null) $$),
  ('logistics_verification_queue_companies', $$ (select public.logistics_verification_queue_companies(10, 0) is not null) $$),
  ('logistics_verification_company', $$ (select public.logistics_verification_company(tests.val('carrier_company')) is not null) $$),
  -- The documents of that file, paged (M2b, 112_logistics_verification_file_pagination): same key.
  ('logistics_verification_company_documents', $$ (select public.logistics_verification_company_documents(tests.val('carrier_company'), 10, 0) is not null) $$),
  ('logistics_review_document', $$ public.logistics_review_document(tests.val('pending_document'), 'approve', null,
       now() + interval '1 year') $$),
  -- What was approved on its own, and its revert (M3, 139_csf_check): same key.
  ('logistics_automatic_approvals', $$ (select public.logistics_automatic_approvals(10, 0) is not null) $$),
  ('logistics_revert_automatic_approval', $$ public.logistics_revert_automatic_approval(tests.val('document'), 'Ajeno') $$),
  ('logistics_review_company', $$ public.logistics_review_company(tests.val('carrier_company'), 'approve') $$),
  ('logistics_document_file', $$ public.logistics_document_file(tests.val('document')) $$),
  ('create_logistics_company_invitation', $$ (select count(*) from public.create_logistics_company_invitation('client_company', 'Ajena', 24)) $$),
  ('revoke_logistics_company_invitation', $$ public.revoke_logistics_company_invitation(tests.val('company_invitation')) $$),
  ('logistics_company_invitations', $$ (select count(*) from public.logistics_company_invitations()) $$),
  ('accept_company_invitation', $$ public.accept_company_invitation(rpad('b24nocompanylink', 43, '0')) $$),
  -- X4: only an admin corrects the person type of a company.
  ('admin_set_company_taxpayer_type', $$ public.admin_set_company_taxpayer_type(tests.val('carrier_company'), 'fisica',
       'Ana Pérez') $$),
  -- Quick pay (I4): the staff of the trip request it; the admins decide and
  -- read the exposure.
  ('request_quick_pay', $$ public.request_quick_pay(tests.val('trip'), 250) $$),
  ('admin_approve_quick_pay', $$ public.admin_approve_quick_pay(tests.val('trip'), true) $$),
  ('admin_reject_quick_pay', $$ public.admin_reject_quick_pay(tests.val('trip'), 'x') $$),
  ('admin_quick_pay_exposure', $$ (select count(*) from public.admin_quick_pay_exposure()) $$),
  -- Assigned route (T1, D31-E1): only the operator assigned to the trip confirms it.
  ('acknowledge_trip_route', $$ public.acknowledge_trip_route(tests.val('trip')) $$),
  ('request_trip_route_path', $$ public.request_trip_route_path(tests.val('trip')) $$);

-- The seed's notifications, captured as the owner: the outsider cannot read
-- them (notifications_select_own), so the call must get their ids from here.
-- (Not those of the principal of Logística: since L9 the seed's company in review
-- notifies him, and marking his own notice read is his to do, not a breach.)
create table tests.foreign_notifications as
  select n.id from public.notifications n
  where n.user_id::text not like 'b2400000-%'
    and not exists (select 1 from public.profiles p where p.id = n.user_id and p.role = 'logistics');
grant select on tests.foreign_notifications to authenticated;
select ok(
  exists (select 1 from tests.foreign_notifications where id is not null),
  'the RPC matrix has notifications of other users to mark'
);

-- RPCs without a foreign target: they act on the caller's own rows only
-- (reviewed in docs/seguridad.md). register_push_token reassigns a token to
-- the device's current user by design. invitation_preview (G1b) is public by
-- design: the token is the credential, and it returns no id (29_invitations
-- covers the guessed, expired, used and revoked tokens).
create table tests.self_scoped (fn text);
insert into tests.self_scoped values
  ('auth_role'), ('auth_company_id'), ('auth_shipper_company_id'), ('auth_fleet_company_id'), ('auth_operator_id'),
  ('is_admin'), ('is_logistics'),
  -- L1: whether the caller is an active employee with the permission (false for anyone else).
  ('has_logistics_permission'),
  -- N8: what the caller may do in their own client company, and the links, the team and the history of
  -- that company alone (no argument names another one).
  ('auth_client_company_id'), ('client_allows'), ('auth_managed_company_id'), ('client_notice_visible'),
  ('create_client_employee_invitation'), ('client_team'), ('client_team_history'),
  -- N7: whether the caller's company gets new loads, whether they run an operator, and the people whose
  -- ratings they read. The stars of a carrier (average and count alone) are for every client by design.
  ('coordinates_operator'), ('staff_rating_summaries'), ('carrier_rating_summaries'),
  -- Q3: what the clients say of the caller's own carrier, for its Gerente (no argument names another
  -- company); anyone else gets 42501 (160_company_ratings).
  ('company_rating_summary'), ('company_ratings'),
  -- L9: whether the caller consulted a file a moment ago (audit_log); the policy of the reviewers reads it.
  ('logistics_document_object_audited'),
  -- L13: whether a notice of Logística may reach the caller now (their permissions only; it takes no user).
  ('logistics_notice_visible'),
  -- L7: whether the caller reads the trips (or the chat of one) as Logística; false for everyone else.
  ('logistics_reads_trips'), ('logistics_reads_trip'), ('logistics_reads_trip_chat'),
  -- L12: whether the caller may read the board; false for everyone else.
  ('logistics_home_allowed'),
  ('is_company_approved'), ('has_location_consent'), ('create_company'), ('register_company'),
  ('request_company_review'),
  -- W1: whether the caller's own phone is confirmed (82_identity_base).
  ('account_phone_status'),
  -- Y2: the names of the caller's own company, never the phone (163_teammate_phones).
  ('company_teammates'),
  -- X7: about the caller's own pending phone change (96_operator_phone_login).
  ('phone_login_taken'),
  ('auth_carrier_company_id'), ('auth_is_manager'), ('auth_business_unit_ids'), ('can_operate_unit'),
  ('coordinator_runs_document_owner'), ('conversation_business_unit_id'),
  ('create_load'), ('request_brokered_load'), ('record_location_consent'), ('revoke_location_consent'), ('register_push_token'),
  -- M4: the caller's own browser; another account's moves only with the browser's own keys (140_web_push).
  ('register_web_push_subscription'),
  ('consume_rate_limit'), ('track_product_event'), ('invitation_preview'),
  -- G4: creates a business unit in the caller's own company (the Gerente's).
  ('create_business_unit'),
  -- H5: a site's typical time from the caller's own trips (others' only from
  -- 2 carriers up; 46_site_dwell); a site without them answers the default.
  ('site_dwell_estimate'),
  -- I1: the caller accepts the terms for themself.
  ('accept_terms'),
  -- I4: the current quick pay fee, the same for every carrier staff (no
  -- row); the shipper and the operator get 42501 (59_quick_pay).
  ('carrier_quick_pay_fee_bps'),
  -- R4: what blocks the hombre-camión's units, of the caller's own company
  -- only (no argument); others get 42501 (68_trip_document_gate).
  ('carrier_owner_operator_gate'),
  -- P3: the public feed of integrated changes, summaries and dates only, the
  -- same for every account (73_pipeline_changelog).
  ('pipeline_changelog'),
  -- AWS17: the minimum version of the app and its store link, the same for
  -- everyone, signed in or not (95_mobile_min_version).
  ('mobile_app_requirements');
-- AWS12: on AWS only (infra/postgres/compat/09_cognito_accounts.sql), the
-- caller's own auth.users row from the verified claims of its Cognito token;
-- no argument names another account (infra/postgres/tests/cognito-accounts).
insert into tests.self_scoped
select 'cognito_sync_account' where to_regprocedure('public.cognito_sync_account(jsonb)') is not null;

select set_eq(
  $$ select fn from tests.rpc_calls union select fn from tests.self_scoped $$,
  $$ select p.proname::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef and has_function_privilege('authenticated', p.oid, 'execute') $$,
  'every client RPC is in the RPC matrix or on the reviewed self-scoped list'
);

-- Fingerprint of every table of the matrix (as the database owner).
create function tests.db_hash()
returns text
language plpgsql
as $$
declare
  v_tbl text;
  v_part text;
  v_all text := '';
begin
  for v_tbl in select tbl from tests.ownership order by tbl loop
    execute format('select md5(coalesce(string_agg(x::text, %L order by x::text), %L)) from %s x', ',', '', v_tbl)
    into v_part;
    v_all := v_all || v_part;
  end loop;
  return md5(v_all);
end;
$$;

-- Calls that succeeded and changed data or returned something. Each call is
-- rolled back.
create function tests.rpc_breaches(p_uid uuid)
returns setof text
language plpgsql
as $$
declare
  r record;
  v_before text;
  v_result text;
  v_breach text;
begin
  for r in select fn, call from tests.rpc_calls order by fn, call loop
    v_breach := null;
    v_before := tests.db_hash();
    begin
      perform tests.act_as(p_uid);
      execute format('select (%s)::text', r.call) into v_result;
      reset role;
      if tests.db_hash() <> v_before then
        v_breach := r.fn || ' changed data';
      elsif coalesce(v_result, '') not in ('', 'false', '0') then
        v_breach := r.fn || ' returned ' || left(v_result, 80);
      end if;
      raise exception 'b24_rollback';
    exception
      -- The expected refusal.
      when insufficient_privilege then
        v_breach := null;
      -- H2 (D29): the trip link answers every caller it is not meant for
      -- with this one error, so it cannot tell them apart (47_trip_operator_links).
      when invalid_parameter_value then
        -- L9: a client or a Gerente who registered a company is who takes the link of
        -- Logística; with a link that is not theirs the answer is the one "invalid" error.
        if not (
          (r.fn = 'open_trip_operator_link' and sqlerrm = 'invalid or expired link')
          or (r.fn = 'accept_company_invitation' and sqlerrm = 'invalid or expired invitation')
        ) then
          v_breach := r.fn || ' failed with ' || sqlstate || ' instead of 42501: ' || left(sqlerrm, 80);
        end if;
      when others then
        -- Any other error (a missing function, a wrong argument, a broken
        -- fixture) means the call never reached its access check: report it
        -- instead of counting it as a refusal.
        if sqlerrm <> 'b24_rollback' then
          v_breach := r.fn || ' failed with ' || sqlstate || ' instead of 42501: ' || left(sqlerrm, 80);
        end if;
    end;
    reset role;
    if v_breach is not null then
      return next v_breach;
    end if;
  end loop;
end;
$$;

select is_empty($$ select * from tests.rpc_breaches('b2400000-0000-4000-8000-000000000001') $$,
  'RPCs: an outsider shipper cannot act on or read the seed''s rows');
select is_empty($$ select * from tests.rpc_breaches('b2400000-0000-4000-8000-000000000002') $$,
  'RPCs: an outsider carrier cannot act on or read the seed''s rows');
select is_empty($$ select * from tests.rpc_breaches('b2400000-0000-4000-8000-000000000003') $$,
  'RPCs: an outsider operator cannot act on or read the seed''s rows');
select is_empty($$ select * from tests.rpc_breaches('b2400000-0000-4000-8000-000000000004') $$,
  'RPCs: an operator without a company cannot act on or read the seed''s rows (nor take someone else''s invitation)');

-- Logística (W2) calls every RPC on the seed's rows: it lists and quotes the
-- brokered load, and nothing else answers it.
select results_eq(
  $$ select split_part(b, ' ', 1) from tests.rpc_breaches('5eed0001-0000-4000-8000-000000000015') b order by 1 $$,
  $$ select * from (values ('admin_brokered_loads'), ('admin_quote_brokered_load'), ('assign_load_responsible'),
            ('logistics_add_expense'), ('logistics_update_expense'), ('logistics_delete_expense'),
            ('logistics_add_fixed_cost'), ('logistics_update_fixed_cost'), ('logistics_set_budget'),
            ('logistics_delete_budget'), ('logistics_finance_accrual'), ('logistics_finance_cashflow'),
            ('logistics_finance_open_items'), ('logistics_finance_trip_margins'),
            ('logistics_finance_budget_vs_actual'), ('logistics_approve_quick_pay'),
            ('logistics_reject_quick_pay'), ('logistics_quick_pay_exposure'),
            ('logistics_record_freight_payment'), ('logistics_finance_recordable'), ('logistics_finance_payments'),
            ('reverse_freight_payment'),
            ('create_logistics_employee_invitation'), ('deactivate_logistics_employee'), ('load_is_brokered'),
            ('logistics_assignees'), ('logistics_available_trucks'), ('logistics_cancel_load'),
            ('logistics_decide_margin_approval'), ('logistics_load_facts'), ('logistics_load_reach'), ('logistics_margin_approvals_inbox'),
            ('logistics_home'), ('logistics_loads'), ('logistics_team'), ('logistics_directory_company'),
            ('logistics_directory_list'), ('logistics_directory_company_summary'),
            ('logistics_directory_company_vehicles'), ('logistics_directory_company_documents'),
            ('logistics_verification_queue_documents'), ('logistics_verification_queue_companies'),
            ('logistics_verification_queue'), ('logistics_verification_company'),
            ('logistics_verification_company_documents'), ('logistics_review_document'),
            ('logistics_automatic_approvals'), ('logistics_revert_automatic_approval'),
            ('logistics_review_company'), ('logistics_document_file'), ('create_logistics_company_invitation'),
            ('revoke_logistics_company_invitation'), ('logistics_company_invitations'),
            ('revoke_logistics_employee_invitation'), ('set_logistics_employee_limits'),
            ('set_logistics_employee_permissions'),
            ('logistics_carrier_holds'), ('logistics_hold_carrier'), ('logistics_release_carrier'),
            ('logistics_hold_policy'),
            ('client_administration'), ('create_client_recovery_invitation'), ('recover_client_administration') ) v(n) order by 1 $$,
  'RPCs: logistics reaches the brokered load of the seed and, as the principal, the team (and Finanzas) (nothing else answers it)'
);
-- N9: and those of the administration of a client do their work, instead of failing on the way.
select results_eq(
  $$ select regexp_replace(b, ' returned .*', ' answered') from tests.rpc_breaches('5eed0001-0000-4000-8000-000000000015') b
     where b ~ '^(client_administration|create_client_recovery_invitation|recover_client_administration) ' order by 1 $$,
  $$ values ('client_administration answered'), ('create_client_recovery_invitation changed data'),
            ('recover_client_administration changed data') $$,
  'RPCs: Logística reads, invites to and recovers the administration of a client'
);

-- The coordinator of another business unit of the same company (Héctor,
-- "Regional Monterrey") on the rows of "Corredor MTY–GDL": unit CS53-01, trip T1
-- with Pedro López, their conversations and offers.
create function tests.rpc_breaches_of(p_uid uuid, p_fns text[])
returns setof text
language plpgsql
as $$
declare
  v_saved tests.rpc_calls[] := array(select r from tests.rpc_calls r);
begin
  delete from tests.rpc_calls where not (fn = any (p_fns));
  return query select * from tests.rpc_breaches(p_uid);
  delete from tests.rpc_calls;
  insert into tests.rpc_calls select * from unnest(v_saved);
end;
$$;

-- L1: ...and the team, which is the principal's alone. An employee of
-- Logística, with a permission, runs none of it.
select is_empty(
  $$ select * from tests.rpc_breaches_of('b2400000-0000-4000-8000-000000000005', array[
       'create_logistics_employee_invitation', 'revoke_logistics_employee_invitation',
       'set_logistics_employee_permissions', 'set_logistics_employee_limits', 'deactivate_logistics_employee',
       'reactivate_logistics_employee', 'logistics_team', 'admin_set_logistics', 'admin_quote_brokered_load',
       'admin_brokered_loads', 'load_is_brokered', 'assign_load_responsible', 'logistics_employee_activity',
       -- L10, M1b: Finanzas needs its own keys, and this employee holds none.
       'logistics_add_expense', 'logistics_update_expense', 'logistics_delete_expense', 'logistics_add_fixed_cost',
       'logistics_update_fixed_cost', 'logistics_set_budget', 'logistics_delete_budget', 'logistics_finance_accrual',
       'logistics_finance_cashflow', 'logistics_finance_open_items', 'logistics_finance_trip_margins',
       'logistics_finance_budget_vs_actual', 'logistics_approve_quick_pay', 'logistics_reject_quick_pay',
       'logistics_payment_inbox', 'logistics_quick_pay_exposure', 'logistics_record_freight_payment',
       'logistics_finance_recordable', 'logistics_finance_payments', 'logistics_finance_trip_options',
       'logistics_finance_outcomes',
       -- O1: only the principal and the admin take out a payment.
       'reverse_freight_payment',
       -- L4: the employee here holds loads.view only: no cancelling, no rejecting a client's quote.
       'logistics_cancel_load', 'reject_brokered_quote',
       -- N10, Q5: a load is corrected, and its quote asked for as urgent, by its client alone.
       'correct_load', 'request_urgent_quote',
       -- L8: the Directorio needs directory.view.
       'logistics_directory_list', 'logistics_directory_company', 'logistics_directory_company_summary',
       'logistics_directory_company_vehicles', 'logistics_directory_company_documents',
       -- L5: the margin is the principal's; the employee here has no offers.respond.
       'logistics_accept_offer', 'logistics_decide_margin_approval', 'logistics_margin_approvals_inbox',
       'logistics_min_margin', 'set_logistics_min_margin',
       -- L9: this employee holds neither directory.verify nor directory.invite.
       'logistics_verification_queue', 'logistics_verification_company', 'logistics_review_document',
       'logistics_verification_company_documents', 'logistics_verification_queue_documents', 'logistics_verification_queue_companies',
       'logistics_automatic_approvals', 'logistics_revert_automatic_approval',
       'logistics_review_company', 'logistics_document_file', 'create_logistics_company_invitation',
       'revoke_logistics_company_invitation', 'logistics_company_invitations',
       -- N7: nor the pauses of a carrier without the Directorio.
       'logistics_carrier_holds', 'logistics_hold_carrier', 'logistics_release_carrier',
       'logistics_hold_policy', 'set_logistics_hold_policy']) $$,
  'RPCs: an employee of Logística cannot run the principal''s RPCs or the brokered load''s (nor assign or cancel without the key, nor read a history, nor open the Directorio without directory.view)'
);

select is_empty(
  $$ select * from tests.rpc_breaches_of('5eed0001-0000-4000-8000-000000000012', array[
       'set_vehicle_availability', 'clear_vehicle_availability', 'assign_trip', 'cancel_trip', 'report_incident',
       'add_trip_document', 'trip_point_locations', 'send_message', 'mark_conversation_read',
       'is_conversation_participant', 'make_offer', 'counter_offer', 'reject_offer', 'withdraw_offer', 'accept_offer',
       'create_invitation', 'revoke_invitation', 'create_share_link', 'create_trip_operator_link',
       'trip_shared_documents', 'revoke_document_share', 'trip_estimated_end', 'carrier_freight_ledger',
       'trip_backhaul', 'request_quick_pay', 'acknowledge_trip_route', 'request_trip_route_path',
       'vehicle_release_context', 'release_vehicle', 'rename_business_unit', 'archive_business_unit',
       'set_coordinator_units', 'remove_company_member', 'move_vehicle_to_unit', 'move_operator_to_unit']) $$,
  'RPCs: the coordinator of another business unit cannot act on the rows of a business unit'
);

-- T1 (D53): Cobranza is the Gerente's alone. Andrea Cavazos coordinates
-- "Corredor MTY–GDL", the business unit of trip T1, and still gets nothing of
-- its collection; nor may she confirm the operator's route for him.
select is_empty(
  $$ select * from tests.rpc_breaches_of('5eed0001-0000-4000-8000-000000000011', array[
       'carrier_freight_ledger', 'request_quick_pay', 'acknowledge_trip_route']) $$,
  'RPCs: the coordinator of the trip''s own business unit cannot read or act on its collection (D53)'
);
select throws_ok(
  $$ select tests.act_as('5eed0001-0000-4000-8000-000000000011'), public.carrier_quick_pay_fee_bps() $$,
  '42501', null, 'RPCs: nor read the quick pay fee'
);
reset role;

-- Sanity check of the harness: the same call by the right party does change
-- data, so a refusal above is not an artifact of the fixtures.
create function tests.changes_data(p_uid uuid, p_call text)
returns boolean
language plpgsql
as $$
declare
  v_before text := tests.db_hash();
  v_changed boolean;
begin
  begin
    perform tests.act_as(p_uid);
    execute format('select (%s)::text', p_call);
    reset role;
    v_changed := tests.db_hash() <> v_before;
    raise exception 'b24_rollback';
  exception when others then
    if sqlerrm <> 'b24_rollback' then
      raise;
    end if;
  end;
  reset role;
  return v_changed;
end;
$$;

select ok(
  tests.changes_data('5eed0001-0000-4000-8000-000000000008', (select call from tests.rpc_calls where fn = 'report_incident')),
  'harness: the trip''s operator can report the incident the outsiders could not'
);

select ok(
  tests.changes_data('5eed0001-0000-4000-8000-000000000011', (select call from tests.rpc_calls where fn = 'set_vehicle_availability')),
  'harness: the coordinator of the unit''s business unit can set the availability Héctor could not'
);
select ok(
  tests.changes_data('5eed0001-0000-4000-8000-000000000005', (select call from tests.rpc_calls where fn = 'set_vehicle_availability')),
  'harness: the manager can set it too'
);
select ok(
  tests.changes_data('5eed0001-0000-4000-8000-000000000011',
                     (select call from tests.rpc_calls where fn = 'create_invitation' and call like '%''operator'', array%')),
  'harness: the coordinator of the business unit can invite the operator Héctor could not'
);
select ok(
  tests.changes_data('5eed0001-0000-4000-8000-000000000005', (select call from tests.rpc_calls where fn = 'revoke_document_share')),
  'harness: the manager can revoke the share the outsiders could not'
);
select ok(
  tests.changes_data('5eed0001-0000-4000-8000-000000000002', (select call from tests.rpc_calls where fn = 'set_provider_status')),
  'harness: the shipper of the pair can revoke the provider approval'
);

-- R4 (D10-E1): nobody but review_document writes where a review came from.
-- Every persona of the seed is `authenticated`: none may write the column,
-- and each one's direct update is refused.
select ok(
  not has_column_privilege('authenticated', 'public.documents', 'review_source', 'insert, update')
  and not has_column_privilege('anon', 'public.documents', 'review_source', 'select, insert, update'),
  'no client writes documents.review_source (only review_document sets it); anon does not even read it'
);
create function tests.review_source_writers()
returns setof text
language plpgsql
as $$
declare
  p record;
begin
  for p in select uid, label from tests.personas order by uid loop
    begin
      perform tests.act_as(p.uid);
      update public.documents set review_source = 'automatic';
      reset role;
      return next p.label;
    exception when insufficient_privilege then
      reset role;
    end;
  end loop;
end;
$$;
select is_empty($$ select * from tests.review_source_writers() $$,
  'every persona''s update of review_source is refused');

-- ---------------------------------------------------------------------------
-- L14: the permission matrix of the Logística team, employee by employee
-- ---------------------------------------------------------------------------
-- Plan of Logística §1.1 and §1.2. The matrix's employee (Elena) holds, one
-- run at a time, each key alone, all of them, none, and all of them after
-- being deactivated or on a session without the second factor. Every probe
-- below (a read RPC, or a table that must show rows) says which keys open it;
-- the employee's answer must be exactly that. The principal is the oracle of
-- the cells that are theirs: what is never delegated (Equipo, the minimum
-- margin) has an empty list of keys, so not even all of them open it. Any of
-- the keys of a probe opens it, and those of Finanzas only with finance.view (M1b).
-- The seed's trip becomes a brokered one first (as the owner, at the end of
-- the file: nothing above depends on it), so the tables have rows to leak.
update public.loads set brokered = true
where id = (select load_id from public.trips where id = tests.val('trip'));

create table tests.employee_probes (
  name text primary key,
  kind text not null check (kind in ('rpc', 'rows')),
  call text not null,
  needs text[] not null,
  principal boolean not null default true
);
insert into tests.employee_probes (name, kind, call, needs, principal) values
  -- Inicio
  ('logistics_home', 'rpc', 'select count(*) from public.logistics_home()', '{home.view}', true),
  -- Cargas
  ('logistics_loads', 'rpc', 'select count(*) from public.logistics_loads()', '{loads.view}', true),
  ('logistics_load_facts', 'rpc',
   $$ select count(*) from public.logistics_load_facts('5eed0005-0000-4000-8000-000000000026') $$, '{loads.view}', true),
  ('logistics_load_reach', 'rpc',
   $$ select count(*) from public.logistics_load_reach('5eed0005-0000-4000-8000-000000000026') $$, '{loads.view}', true),
  ('logistics_load_offers', 'rpc',
   $$ select count(*) from public.logistics_load_offers('5eed0005-0000-4000-8000-000000000026') $$, '{loads.view}', true),
  ('logistics_available_trucks', 'rpc', 'select count(*) from public.logistics_available_trucks()', '{loads.view}', true),
  ('logistics_load_margin_approvals', 'rpc',
   $$ select count(*) from public.logistics_load_margin_approvals('5eed0005-0000-4000-8000-000000000026') $$,
   '{loads.view}', true),
  ('logistics_load_changes', 'rpc',
   $$ select count(*) from public.logistics_load_changes('5eed0005-0000-4000-8000-000000000026') $$, '{loads.view}', true),
  ('logistics_held_carriers', 'rpc',
   format('select count(*) from public.logistics_held_carriers(array[%L]::uuid[])', tests.val('carrier_company')),
   '{loads.view,directory.view,directory.verify}', true),
  -- Viajes
  ('logistics_incidents', 'rpc', 'select count(*) from public.logistics_incidents()', '{trips.view}', true),
  ('logistics_trips', 'rpc', 'select count(*) from public.logistics_trips()', '{trips.view}', true),
  ('logistics_trip_map', 'rpc', 'select count(*) from public.logistics_trip_map()', '{trips.view}', true),
  ('logistics_trip_detail', 'rpc',
   format('select count(*) from public.logistics_trip_detail(%L)', tests.val('trip')), '{trips.view}', true),
  ('logistics_trip_coverage', 'rpc',
   format('select count(*) from public.logistics_trip_coverage(%L)', tests.val('trip')), '{trips.view}', true),
  ('trips (rows)', 'rows', 'select count(*) from public.trips', '{trips.view}', true),
  ('trip_events (rows)', 'rows', 'select count(*) from public.trip_events', '{trips.view}', true),
  ('trip_locations (rows)', 'rows', 'select count(*) from public.trip_locations', '{trips.view}', true),
  ('conversations (rows)', 'rows', 'select count(*) from public.conversations', '{trips.chats}', true),
  ('messages (rows)', 'rows', 'select count(*) from public.messages', '{trips.chats}', true),
  -- Directorio
  ('logistics_directory_list', 'rpc', 'select count(*) from public.logistics_directory_list()', '{directory.view}', true),
  ('logistics_directory_company', 'rpc',
   format('select public.logistics_directory_company(%L)', tests.val('carrier_company')), '{directory.view}', true),
  ('logistics_directory_company_summary', 'rpc',
   format('select public.logistics_directory_company_summary(%L)', tests.val('carrier_company')), '{directory.view}', true),
  ('logistics_directory_company_vehicles', 'rpc',
   format('select public.logistics_directory_company_vehicles(%L, 10, 0)', tests.val('carrier_company')), '{directory.view}', true),
  ('logistics_directory_company_documents', 'rpc',
   format('select public.logistics_directory_company_documents(%L, 10, 0)', tests.val('carrier_company')), '{directory.view}', true),
  ('trip_ratings (rows)', 'rows', 'select count(*) from public.trip_ratings', '{directory.view}', true),
  ('logistics_carrier_holds', 'rpc',
   format('select count(*) from public.logistics_carrier_holds(%L)', tests.val('carrier_company')),
   '{directory.view,directory.verify}', true),
  ('logistics_hold_policy', 'rpc', 'select count(*) from public.logistics_hold_policy()',
   '{directory.view,directory.verify}', true),
  ('logistics_verification_queue', 'rpc', 'select public.logistics_verification_queue()', '{directory.verify}', true),
  ('logistics_verification_company', 'rpc',
   format('select public.logistics_verification_company(%L)', tests.val('carrier_company')), '{directory.verify}', true),
  ('logistics_verification_company_documents', 'rpc',
   format('select public.logistics_verification_company_documents(%L, 10, 0)', tests.val('carrier_company')),
   '{directory.verify}', true),
  ('logistics_verification_queue_documents', 'rpc', 'select public.logistics_verification_queue_documents(10, 0)',
   '{directory.verify}', true),
  ('logistics_verification_queue_companies', 'rpc', 'select public.logistics_verification_queue_companies(10, 0)',
   '{directory.verify}', true),
  ('logistics_automatic_approvals', 'rpc', 'select public.logistics_automatic_approvals(10, 0)',
   '{directory.verify}', true),
  ('verification_reviews (rows)', 'rows', 'select count(*) from public.verification_reviews', '{directory.verify}', true),
  ('logistics_company_invitations', 'rpc', 'select count(*) from public.logistics_company_invitations()',
   '{directory.invite}', true),
  -- Finanzas (M1b)
  ('logistics_finance_accrual', 'rpc',
   'select count(*) from public.logistics_finance_accrual(current_date - 30, current_date)', '{finance.view}', true),
  ('logistics_finance_payments', 'rpc', 'select count(*) from public.logistics_finance_payments()', '{finance.view}', true),
  ('logistics_payment_inbox', 'rpc', 'select count(*) from public.logistics_payment_inbox()', '{finance.view}', true),
  ('logistics_quick_pay_exposure', 'rpc', 'select count(*) from public.logistics_quick_pay_exposure()',
   '{finance.view}', true),
  ('logistics_finance_cashflow', 'rpc',
   'select count(*) from public.logistics_finance_cashflow(current_date - 30, current_date)', '{finance.view}', true),
  ('logistics_finance_outcomes', 'rpc',
   'select count(*) from public.logistics_finance_outcomes(current_date - 30, current_date)', '{finance.view}', true),
  ('logistics_finance_trip_margins', 'rpc',
   'select count(*) from public.logistics_finance_trip_margins(current_date - 30, current_date)', '{finance.view}', true),
  ('logistics_finance_budget_vs_actual', 'rpc',
   'select count(*) from public.logistics_finance_budget_vs_actual(date_trunc(''month'', current_date)::date)',
   '{finance.view}', true),
  ('logistics_finance_open_items', 'rpc', 'select count(*) from public.logistics_finance_open_items()',
   '{finance.view}', true),
  ('finance_expenses (rows)', 'rows', 'select count(*) from public.finance_expenses', '{finance.view}', true),
  ('logistics_finance_recordable', 'rpc', 'select count(*) from public.logistics_finance_recordable()',
   '{finance.record}', true),
  ('finance.expenses (gate)', 'rows', 'select public.logistics_finance_can(''finance.expenses'')::integer',
   '{finance.expenses}', true),
  ('finance.authorize (gate)', 'rows', 'select public.logistics_finance_can(''finance.authorize'')::integer',
   '{finance.authorize}', true),
  -- Never delegated, and the tables the employee never reads directly (the RPCs above are their door).
  ('logistics_team', 'rpc', 'select count(*) from public.logistics_team()', '{}', true),
  ('logistics_min_margin', 'rpc', 'select public.logistics_min_margin()', '{}', true),
  ('logistics_margin_approvals_inbox', 'rpc', 'select count(*) from public.logistics_margin_approvals_inbox()', '{}', true),
  ('logistics_margin_approvals (rows)', 'rows', 'select count(*) from public.logistics_margin_approvals', '{}', true),
  ('loads (rows)', 'rows', 'select count(*) from public.loads', '{}', true),
  ('load_client_prices (rows)', 'rows', 'select count(*) from public.load_client_prices', '{}', true),
  ('offers (rows)', 'rows', 'select count(*) from public.offers', '{}', true),
  ('audit_log (rows)', 'rows', 'select count(*) from public.audit_log', '{}', false),
  ('companies (rows)', 'rows', 'select count(*) from public.companies', '{}', false),
  ('documents (rows)', 'rows', 'select count(*) from public.documents', '{}', false),
  ('freight_ledgers (rows)', 'rows', 'select count(*) from public.freight_ledgers', '{}', false),
  ('freight_payment_reversals (rows)', 'rows', 'select count(*) from public.freight_payment_reversals', '{}', false),
  -- O1: taking out a payment is the principal's alone, whatever keys the employee holds.
  ('reverse_freight_payment', 'rpc', format('select public.reverse_freight_payment(%L, ''Motivo'')', tests.val('payment')),
   '{}', true);
grant select on tests.employee_probes to authenticated;

-- What the probes open for `p_uid` with `p_aal`: "allowed" when the call does
-- not fail (a "rows" probe: and shows a row), "denied" on 42501 or no row.
-- Any other error is the probe's own, and is reported as such.
create function tests.probe_outcomes(p_uid uuid, p_aal text)
returns table (name text, outcome text)
language plpgsql
as $$
declare
  r record;
  v_result text;
begin
  for r in select * from tests.employee_probes order by name loop
    name := r.name;
    begin
      perform set_config('request.jwt.claims',
        json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
      set local role authenticated;
      execute r.call into v_result;
      reset role;
      outcome := case when r.kind = 'rows' and coalesce(v_result::bigint, 0) = 0 then 'denied' else 'allowed' end;
    exception
      when insufficient_privilege then
        reset role;
        outcome := 'denied';
      when others then
        reset role;
        outcome := 'error ' || sqlstate || ' ' || left(sqlerrm, 60);
    end;
    return next;
  end loop;
end;
$$;

-- The probes that disagree with the plan's matrix for an employee holding `p_perms`
-- (as the owner this sets their keys, so every call here runs in the test's transaction).
create function tests.employee_diff(p_perms text[], p_active boolean default true, p_aal text default 'aal2')
returns setof text
language plpgsql
as $$
declare
  v_uid constant uuid := 'b2400000-0000-4000-8000-000000000005';
begin
  delete from public.logistics_permissions where user_id = v_uid;
  insert into public.logistics_permissions (user_id, perm, granted_by)
  select v_uid, k, '5eed0001-0000-4000-8000-000000000015' from unnest(p_perms) k;
  update public.logistics_staff
  set active = p_active, deactivated_at = case when p_active then null else now() end
  where user_id = v_uid;
  return query
  select format('%s: %s (expected %s)', o.name, o.outcome,
                case when p.needs && p_perms and (p.needs[1] not like 'finance.%' or 'finance.view' = any (p_perms))
                  and p_active and p_aal = 'aal2' then 'allowed' else 'denied' end)
  from tests.probe_outcomes(v_uid, p_aal) o
  join tests.employee_probes p on p.name = o.name
  where o.outcome <> case when p.needs && p_perms and (p.needs[1] not like 'finance.%' or 'finance.view' = any (p_perms))
                  and p_active and p_aal = 'aal2' then 'allowed' else 'denied' end;
end;
$$;

select is_empty(
  $$ select k.perm || ' -> ' || d
     from public.logistics_permission_keys k
     cross join lateral tests.employee_diff(array[k.perm]) d $$,
  'matrix: an employee holding one key alone opens exactly what that key opens (Inicio, Cargas, Viajes, chats, Directorio, Finanzas)'
);
select is_empty(
  $$ select * from tests.employee_diff(array(select perm from public.logistics_permission_keys)) $$,
  'matrix: an employee with every key opens no Equipo, minimum margin or table of the principal'
);
select is_empty(
  $$ select * from tests.employee_diff(array(select perm from public.logistics_permission_keys where tab <> 'finance')) $$,
  'matrix: an employee with every key but those of Finanzas opens nothing of Finanzas (M1b)'
);
select is_empty($$ select * from tests.employee_diff('{}') $$,
  'matrix: an employee without keys opens nothing');
select is_empty(
  $$ select * from tests.employee_diff(array(select perm from public.logistics_permission_keys), false) $$,
  'matrix: a deactivated employee opens nothing, even with the keys and the token still valid');
select is_empty(
  $$ select * from tests.employee_diff(array(select perm from public.logistics_permission_keys), true, 'aal1') $$,
  'matrix: an employee without the second factor (aal1) opens nothing (L-D7)');
select is_empty(
  $$ select o.name || ': ' || o.outcome
     from tests.probe_outcomes('5eed0001-0000-4000-8000-000000000015', 'aal2') o
     join tests.employee_probes p on p.name = o.name
     where o.outcome <> case when p.principal then 'allowed' else 'denied' end $$,
  'matrix: the principal opens every probe that is theirs (Finanzas, Equipo, margin) and not the admin''s tables'
);

select * from finish();
rollback;
