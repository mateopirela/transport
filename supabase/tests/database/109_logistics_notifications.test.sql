-- L13 · Avisos transversales de Logística (L-D6), base de datos:
--   * the routing table logistics_notice_perm: a permission per notice an
--     employee can receive, '' for a decision on their own request, null for the
--     principal's alone;
--   * document_expiring reaches the principal and the employees with
--     `directory.view` (not one with another key, not a deactivated one, not a
--     client of the Directorio), once per document and threshold, with the
--     company; an archived company is not followed; the company and the operator
--     still get theirs;
--   * the brokered notices (a request, an offer) reach the employees with
--     `loads.view` and nobody else of Logística;
--   * the tab: an employee reads only the notices of the permissions they hold
--     now (taking a key away hides its notices at once), the principal reads all
--     of his, nobody reads another person's, a client reads his as before;
--   * the dispatcher (claim_notifications) closes, without sending, the notices
--     of an employee who lost the key or was deactivated, and still sends the
--     others;
--   * taking the role of principal away deletes his notices of Logística;
--   * nobody calls the internal routing functions.
-- freight_overdue to the principal and not to an employee: 53_freight_ledger.
begin;
create extension if not exists pgtap with schema extensions;

select plan(40);

create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a1300000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.cid(p_n integer)
returns uuid
language sql
immutable
as $$ select ('c1300000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'l13-' || p_n || '@l13.test', now(),
          jsonb_build_object('role', p_role, 'phone', '+525500000000', 'full_name', 'Prueba ' || p_n), now(), now());
$$;

-- Runs p_sql as user p_n (role authenticated) and returns its first value.
create function tests.run(p_n integer, p_sql text, p_aal text default 'aal2')
returns text
language plpgsql
as $$
declare
  v text;
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', tests.id(p_n), 'role', 'authenticated', 'aal', p_aal)::text, true);
  execute 'set local role authenticated';
  execute p_sql into v;
  execute 'reset role';
  return v;
exception
  when others then
    execute 'reset role';
    raise;
end;
$$;

-- What user p_n reads in the tab: their notices of a type.
create function tests.reads(p_n integer, p_type text, p_aal text default 'aal2')
returns integer
language sql
as $$
  select tests.run(p_n, format('select count(*) from public.notifications where type = %L', p_type), p_aal)::integer
$$;

-- What was written for user p_n (as the owner).
create function tests.notices(p_n integer, p_type text)
returns integer
language sql
as $$
  select count(*)::integer from public.notifications where user_id = tests.id(p_n) and type = p_type::public.notification_type
$$;

grant execute on all functions in schema tests to authenticated, anon;

-- ---------------------------------------------------------------------------
-- Fixtures: 1 P principal · 2 D employee with directory.view · 3 L employee with
-- loads.view only · 4 X employee with directory.view, deactivated · 5 N employee
-- with no key · 6 S client of company 1 · 7 G Gerente of company 2 (carrier) ·
-- 8 B employee with directory.view and loads.view
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'logistics_employee'), (3, 'logistics_employee'), (4, 'logistics_employee'),
  (5, 'logistics_employee'), (6, 'shipper'), (7, 'manager'), (8, 'logistics_employee')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(1);

insert into public.logistics_staff (user_id, active, deactivated_at) values
  (tests.id(2), true, null), (tests.id(3), true, null), (tests.id(4), false, now()),
  (tests.id(5), true, null), (tests.id(8), true, null);
insert into public.logistics_permissions (user_id, perm) values
  (tests.id(2), 'directory.view'), (tests.id(3), 'loads.view'), (tests.id(4), 'directory.view'),
  (tests.id(8), 'directory.view'), (tests.id(8), 'loads.view');

insert into public.companies (id, type, legal_name, rfc, status, taxpayer_type, contact_name, contact_email) values
  (tests.cid(1), 'shipper', 'Cliente L13TEST SA de CV', 'EWD050505GH5', 'approved', 'moral', 'Cliente', 'c@l13.test'),
  (tests.cid(2), 'carrier', 'Fletes L13TEST SA de CV', 'FWD040404CD4', 'approved', 'moral', 'Gerente', 'g@l13.test'),
  (tests.cid(3), 'shipper', 'Archivada L13TEST SA de CV', 'QWD030303AB3', 'approved', 'moral', 'Otra', 'o@l13.test');
update public.profiles set company_id = tests.cid(1) where id = tests.id(6);
update public.profiles set company_id = tests.cid(2) where id = tests.id(7);
update public.companies set archived_at = now() where id = tests.cid(3);

-- Start clean: the fixtures and the seed raised notices of their own.
update public.documents set status = 'approved', expires_at = null where status = 'pending_review';
delete from public.notifications;
delete from public.document_expiry_notices;

-- ---------------------------------------------------------------------------
-- The routing table
-- ---------------------------------------------------------------------------
select is(public.logistics_notice_perm('document_expiring'), 'directory.view', 'a document about to expire opens with directory.view');
select is(public.logistics_notice_perm('offer_received'), 'loads.view', 'an offer opens with loads.view');
select is(public.logistics_notice_perm('incident_reported'), 'trips.view', 'an incident opens with trips.view');
select is(public.logistics_notice_perm('verification_pending'), 'directory.verify', 'a review opens with directory.verify');
select is(public.logistics_notice_perm('margin_approval_decided'), '', 'the decision on their own request reaches any active employee');
select is(public.logistics_notice_perm('freight_overdue'), 'finance.view', 'an overdue payment opens with finance.view (M1b)');
select is(public.logistics_notice_perm('margin_approval_requested'), null, 'a margin approval to decide is never an employee''s');
select is(public.logistics_notice_perm('load_match'), null, 'nor a notice of another area');

-- ---------------------------------------------------------------------------
-- A document about to expire
-- ---------------------------------------------------------------------------
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
select tests.cid(1), r.id, 'company', tests.cid(1),
       tests.cid(1) || '/company/' || tests.cid(1) || '/' || gen_random_uuid() || '.pdf', 'approved', now() + interval '5 days'
from public.document_requirements r
where r.owner_type = 'company' and r.company_type = 'shipper' and r.archived_at is null
order by r.sort_order limit 1;
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
select tests.cid(3), r.id, 'company', tests.cid(3),
       tests.cid(3) || '/company/' || tests.cid(3) || '/' || gen_random_uuid() || '.pdf', 'approved', now() + interval '5 days'
from public.document_requirements r
where r.owner_type = 'company' and r.company_type = 'shipper' and r.archived_at is null
order by r.sort_order limit 1;

select set_config('request.jwt.claims', '', true);
select is(public.process_document_expiry(), 2, 'two documents are about to expire');
select is(tests.notices(1, 'document_expiring'), 1, 'the principal is told (only of the company that is not archived)');
select is(tests.notices(2, 'document_expiring'), 1, 'and the employee with directory.view');
select is(tests.notices(8, 'document_expiring'), 1, 'and the one with that key among others');
select is(tests.notices(3, 'document_expiring'), 0, 'not the employee with only loads.view');
select is(tests.notices(5, 'document_expiring'), 0, 'not the one with no key');
select is(tests.notices(4, 'document_expiring'), 0, 'not the deactivated one');
select is(tests.notices(6, 'document_expiring'), 1, 'the client company is told as before');
select is(
  (select n.data ->> 'companyName' from public.notifications n where n.user_id = tests.id(1) and n.type = 'document_expiring'),
  'Cliente L13TEST SA de CV', 'the notice of Logística names the company');
select is(
  (select (n.data ->> 'logistics')::boolean from public.notifications n where n.user_id = tests.id(1) and n.type = 'document_expiring'),
  true, 'and is marked as written for Logística');
select is(
  (select n.data ->> 'logistics' from public.notifications n where n.user_id = tests.id(6) and n.type = 'document_expiring'),
  null, 'the one of the client is not');
select is(public.process_document_expiry(), 0, 'a second run warns of nothing new');
select is(tests.notices(1, 'document_expiring'), 1, 'so nobody gets it twice');

-- ---------------------------------------------------------------------------
-- The brokered notices
-- ---------------------------------------------------------------------------
select public.notify_brokered_staff('brokered_load_requested', '{"originCity":"Monterrey","destinationCity":"Guadalajara"}'::jsonb);
select is(tests.notices(1, 'brokered_load_requested'), 1, 'a new request reaches the principal');
select is(tests.notices(3, 'brokered_load_requested'), 1, 'and the employee with loads.view');
select is(tests.notices(8, 'brokered_load_requested'), 1, 'and the one with loads.view among others');
select is(tests.notices(2, 'brokered_load_requested') + tests.notices(4, 'brokered_load_requested') + tests.notices(5, 'brokered_load_requested'),
  0, 'but not the employees without that key, nor the deactivated one');

-- ---------------------------------------------------------------------------
-- The tab
-- ---------------------------------------------------------------------------
select is(tests.reads(2, 'document_expiring'), 1, 'the employee with directory.view reads the document notice');
select is(tests.reads(2, 'brokered_load_requested'), 0, 'and not the loads one, even if it were written for them');
insert into public.notifications (user_id, type, data)
values (tests.id(2), 'brokered_load_requested', '{}'::jsonb), (tests.id(5), 'document_expiring', '{}'::jsonb);
select is(tests.reads(2, 'brokered_load_requested'), 0, 'a notice of a permission they do not hold is hidden');
select is(tests.reads(5, 'document_expiring'), 0, 'an employee with no key reads nothing');
delete from public.logistics_permissions where user_id = tests.id(2) and perm = 'directory.view';
select is(tests.reads(2, 'document_expiring'), 0, 'taking the key away hides its notices at once');
insert into public.logistics_permissions (user_id, perm) values (tests.id(2), 'directory.view');
select is(tests.reads(1, 'document_expiring'), 1, 'the principal reads his');
select is(tests.reads(6, 'document_expiring'), 1, 'the client reads his, as before');
select is(tests.reads(2, 'document_expiring', 'aal1'), 0, 'without the second factor an employee reads nothing');

-- ---------------------------------------------------------------------------
-- The dispatcher
-- ---------------------------------------------------------------------------
update public.notifications set dispatched_at = null, dispatch_retry_at = null;
delete from public.logistics_permissions where user_id = tests.id(8) and perm = 'loads.view';
select set_config('request.jwt.claims', jsonb_build_object('role', 'service_role')::text, true);
set local role service_role;
select count(*) from public.claim_notifications(500, 60);
reset role;
select is(
  (select count(*)::integer from public.notifications
   where user_id = tests.id(8) and type = 'brokered_load_requested' and dispatch_error = 'recipient_inactive'),
  1, 'the notice of a key that was taken away is closed, not sent');
select is(
  (select count(*)::integer from public.notifications
   where user_id = tests.id(8) and type = 'document_expiring' and dispatch_error is null),
  1, 'the one of a key they still hold goes out');
select is(
  (select count(*)::integer from public.notifications
   where user_id = tests.id(4) and dispatch_error = 'recipient_inactive')
  + (select count(*)::integer from public.notifications
     where user_id = tests.id(5) and type = 'document_expiring' and dispatch_error = 'recipient_inactive'),
  (select count(*)::integer from public.notifications where user_id in (tests.id(4), tests.id(5))),
  'the deactivated one and the one with no key get nothing');

-- ---------------------------------------------------------------------------
-- Taking the role of principal away
-- ---------------------------------------------------------------------------
select tests.new_user(9, 'shipper');
update public.profiles set role = 'admin' where id = tests.id(9);
insert into public.notifications (user_id, type, data) values (tests.id(1), 'freight_overdue', '{}'::jsonb);
select tests.run(9, format('select public.admin_set_logistics(%L, false)', tests.id(1))::text);
select is(
  (select count(*)::integer from public.notifications
   where user_id = tests.id(1) and type in ('document_expiring', 'freight_overdue', 'brokered_load_requested')),
  0, 'when the admin takes the role away, the former principal keeps none of the notices of Logística');

-- ---------------------------------------------------------------------------
-- Internal functions
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
select throws_ok(
  format('select public.logistics_notice_allowed(%L, %L)', tests.id(2), 'document_expiring'),
  '42501', 'logistics_notice_allowed answers only about the caller',
  'the helper refuses to answer about another person unless it is the dispatcher');
select is(
  (select public.logistics_notice_perm('document_expiring')), 'directory.view',
  'and the routing table stays readable');
select ok(
  not has_function_privilege('authenticated', 'public.logistics_notice_allowed(uuid, public.notification_type)', 'execute')
  and not has_function_privilege('anon', 'public.logistics_notice_allowed(uuid, public.notification_type)', 'execute')
  and not has_function_privilege('anon', 'public.logistics_notice_visible(public.notification_type)', 'execute'),
  'nobody asks about the permissions of another person');

select * from finish();
rollback;
