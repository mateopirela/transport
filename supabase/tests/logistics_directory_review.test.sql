begin;

create extension if not exists pgtap;

select plan(40);

-- ---------------------------------------------------------------------------
-- Fixtures (created as the table owner, bypassing RLS)
-- ---------------------------------------------------------------------------

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'logistics@test.local', '', now(), now(), now()),
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin@test.local', '', now(), now(), now()),
  ('00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'client@test.local', '', now(), now(), now()),
  ('00000000-0000-0000-0000-0000000000a4', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'carrier@test.local', '', now(), now(), now()),
  ('00000000-0000-0000-0000-0000000000a5', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'operator@test.local', '', now(), now(), now())
on conflict (id) do nothing;

insert into public.profiles (id, role)
values
  ('00000000-0000-0000-0000-0000000000a1', 'logistics'),
  ('00000000-0000-0000-0000-0000000000a2', 'admin'),
  ('00000000-0000-0000-0000-0000000000a3', 'client'),
  ('00000000-0000-0000-0000-0000000000a4', 'carrier'),
  ('00000000-0000-0000-0000-0000000000a5', 'operator')
on conflict (id) do update set role = excluded.role;

-- Documents owned by the carrier (entity kind "carrier", entity id = carrier user)
insert into public.verification_documents (id, owner_id, entity_kind, entity_id, document_type, status, requires_manual_review, auto_signals)
values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a4', 'carrier', '00000000-0000-0000-0000-0000000000a4', 'insurance', 'pending_review', true, '{"validable": false}'::jsonb),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a4', 'carrier', '00000000-0000-0000-0000-0000000000a4', 'permit', 'pending_review', true, '{"inconsistencies": ["name_mismatch"]}'::jsonb),
  ('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000a4', 'carrier', '00000000-0000-0000-0000-0000000000a4', 'permit', 'pending_review', true, '{"special_authorization": true}'::jsonb),
  ('10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000a4', 'carrier', '00000000-0000-0000-0000-0000000000a4', 'insurance', 'pending_review', true, '{"validable": false}'::jsonb),
  ('10000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000a4', 'carrier', '00000000-0000-0000-0000-0000000000a4', 'insurance', 'pending', false, '{}'::jsonb),
  ('10000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-0000000000a4', 'carrier', '00000000-0000-0000-0000-0000000000a4', 'insurance', 'verified', false, '{"validable": true, "auto_validated": true}'::jsonb),
  ('10000000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-0000000000a4', 'carrier', '00000000-0000-0000-0000-0000000000a4', 'permit', 'rejected', false, '{}'::jsonb);

-- Seed review row (history is inserted only through RPCs in normal operation)
insert into public.verification_reviews (entity_kind, entity_id, document_id, reviewer_id, decision, reason, signals)
values ('carrier', '00000000-0000-0000-0000-0000000000a4', '10000000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-0000000000a1', 'reject', 'seed', '{}'::jsonb);

-- ---------------------------------------------------------------------------
-- Table and RLS
-- ---------------------------------------------------------------------------

select has_table('public', 'verification_reviews', 'verification_reviews table exists');

select ok(
  (select relrowsecurity from pg_class where oid = 'public.verification_reviews'::regclass),
  'RLS is enabled on verification_reviews'
);

-- Logistics reads
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*) from public.verification_reviews), 1::bigint, 'logistics can read verification_reviews');

-- Admin reads
reset role;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*) from public.verification_reviews), 1::bigint, 'admin can read verification_reviews');

-- Client cannot read
reset role;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*) from public.verification_reviews), 0::bigint, 'client cannot read verification_reviews');

-- Carrier cannot read
reset role;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*) from public.verification_reviews), 0::bigint, 'carrier cannot read verification_reviews');

-- Operator cannot read
reset role;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a5","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*) from public.verification_reviews), 0::bigint, 'operator cannot read verification_reviews');

-- No direct writes, even for logistics
reset role;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $$insert into public.verification_reviews (entity_kind, entity_id, document_id, reviewer_id, decision, reason, signals)
    values ('carrier', '00000000-0000-0000-0000-0000000000a4', '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'approve', null, '{}'::jsonb)$$,
  '42501',
  null,
  'logistics cannot insert into verification_reviews directly'
);

select lives_ok(
  $$delete from public.verification_reviews$$,
  'direct delete by logistics does not raise (no policy)'
);

reset role;
select is(
  (select count(*) from public.verification_reviews),
  1::bigint,
  'direct delete removed no history rows'
);

-- ---------------------------------------------------------------------------
-- RPCs restricted to logistics/admin
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
set local role authenticated;
select throws_ok(
  $$select * from public.logistics_review_queue()$$,
  '42501',
  null,
  'client cannot call logistics_review_queue'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}', true);
set local role authenticated;
select throws_ok(
  $$select * from public.logistics_review_queue()$$,
  '42501',
  null,
  'carrier cannot call logistics_review_queue'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a5","role":"authenticated"}', true);
set local role authenticated;
select throws_ok(
  $$select * from public.logistics_review_queue()$$,
  '42501',
  null,
  'operator cannot call logistics_review_queue'
);

reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select throws_ok(
  $$select * from public.logistics_review_queue()$$,
  '42501',
  null,
  'anonymous cannot call logistics_review_queue'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $$select * from public.logistics_directory_list('carrier')$$,
  '42501',
  null,
  'client cannot call logistics_directory_list'
);

select throws_ok(
  $$select * from public.logistics_review_history('carrier', '00000000-0000-0000-0000-0000000000a4')$$,
  '42501',
  null,
  'client cannot call logistics_review_history'
);

select throws_ok(
  $$select public.logistics_review_document('10000000-0000-0000-0000-000000000001', 'approve', null)$$,
  '42501',
  null,
  'client cannot call logistics_review_document'
);

select throws_ok(
  $$select public.logistics_invite_account('client', 'nuevo@test.local', null)$$,
  '42501',
  null,
  'client cannot call logistics_invite_account'
);

-- ---------------------------------------------------------------------------
-- Queue and directory as logistics
-- ---------------------------------------------------------------------------

reset role;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*) from public.logistics_review_queue() q where q.document_id = '10000000-0000-0000-0000-000000000001'),
  1::bigint,
  'queue includes documents that require manual review'
);

select is(
  (select count(*) from public.logistics_review_queue() q where q.document_id = '10000000-0000-0000-0000-000000000006'),
  0::bigint,
  'queue excludes documents validated automatically'
);

select lives_ok(
  $$select * from public.logistics_directory_list('carrier')$$,
  'logistics can list the carrier directory'
);

-- ---------------------------------------------------------------------------
-- Review transitions
-- ---------------------------------------------------------------------------

select lives_ok(
  $$select public.logistics_review_document('10000000-0000-0000-0000-000000000001', 'approve', null)$$,
  'logistics can approve a document pending manual review'
);

reset role;
select is(
  (select status::text from public.verification_documents where id = '10000000-0000-0000-0000-000000000001'),
  'verified',
  'approved document is verified'
);

select ok(
  exists (
    select 1 from public.verification_reviews
    where document_id = '10000000-0000-0000-0000-000000000001'
      and decision = 'approve'
      and reviewer_id = '00000000-0000-0000-0000-0000000000a1'
  ),
  'approval is recorded in the review history'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $$select public.logistics_review_document('10000000-0000-0000-0000-000000000002', 'reject', '  ')$$,
  null,
  null,
  'rejecting without a reason fails'
);

select lives_ok(
  $$select public.logistics_review_document('10000000-0000-0000-0000-000000000002', 'reject', 'Documento ilegible')$$,
  'logistics can reject with a reason'
);

reset role;
select is(
  (select status::text from public.verification_documents where id = '10000000-0000-0000-0000-000000000002'),
  'rejected',
  'rejected document has rejected status'
);

select ok(
  exists (
    select 1 from public.notifications
    where user_id = '00000000-0000-0000-0000-0000000000a4'
      and payload->>'document_id' = '10000000-0000-0000-0000-000000000002'
      and type = 'verification_correction_requested'
  ),
  'document owner is notified of the rejection'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $$select public.logistics_review_document('10000000-0000-0000-0000-000000000003', 'request_correction', 'Falta la segunda página')$$,
  'logistics can request a correction'
);

reset role;
select is(
  (select status::text from public.verification_documents where id = '10000000-0000-0000-0000-000000000003'),
  'correction_requested',
  'document moves to correction_requested'
);

select ok(
  exists (
    select 1 from public.notifications
    where user_id = '00000000-0000-0000-0000-0000000000a4'
      and payload->>'document_id' = '10000000-0000-0000-0000-000000000003'
      and type = 'verification_correction_requested'
  ),
  'document owner is notified of the correction request'
);

-- Documents already validated automatically cannot be reviewed
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $$select public.logistics_review_document('10000000-0000-0000-0000-000000000006', 'reject', 'Intento de rechazo')$$,
  null,
  'document_not_reviewable',
  'documents validated automatically cannot be reviewed'
);

reset role;
select is(
  (select count(*) from public.verification_reviews where document_id = '10000000-0000-0000-0000-000000000006'),
  0::bigint,
  'no history is written for the blocked review'
);

-- Admin can review as well
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $$select public.logistics_review_document('10000000-0000-0000-0000-000000000004', 'approve', null)$$,
  'admin can review a document'
);

-- History
reset role;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

select cmp_ok(
  (select count(*) from public.logistics_review_history('carrier', '00000000-0000-0000-0000-0000000000a4')),
  '>=',
  5::bigint,
  'history returns every review for the entity'
);

-- ---------------------------------------------------------------------------
-- Notification queued for logistics when a document needs manual review
-- ---------------------------------------------------------------------------

reset role;
update public.verification_documents
set status = 'pending_review', requires_manual_review = true, auto_signals = '{"validable": false}'::jsonb
where id = '10000000-0000-0000-0000-000000000005';

select ok(
  exists (
    select 1 from public.notifications
    where user_id = '00000000-0000-0000-0000-0000000000a1'
      and payload->>'document_id' = '10000000-0000-0000-0000-000000000005'
      and type = 'verification_review_pending'
  ),
  'logistics is notified when a document enters manual review'
);

-- ---------------------------------------------------------------------------
-- Invitations
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $$select public.logistics_invite_account('client', 'cliente.nuevo@test.local', null)$$,
  'logistics can invite a client'
);

select lives_ok(
  $$select public.logistics_invite_account('carrier', 'transportista.nuevo@test.local', null)$$,
  'logistics can invite a carrier'
);

select throws_ok(
  $$select public.logistics_invite_account('operator', 'operador.nuevo@test.local', null)$$,
  null,
  null,
  'inviting an operator is rejected'
);

select throws_ok(
  $$select public.logistics_invite_account('client', 'no-es-correo', null)$$,
  null,
  null,
  'inviting with an invalid email is rejected'
);

reset role;
select * from finish();
rollback;