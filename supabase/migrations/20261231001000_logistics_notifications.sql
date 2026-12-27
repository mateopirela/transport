-- L13 · Avisos transversales de Logística (L-D6, docs/plan-logistica.md §2 L13).
--
--   * The two notices that only reached the owner company or the admins now
--     also reach Logística: a document about to expire (document_expiring, to
--     the principal and to the employees with `directory.view`) and an overdue
--     payment (freight_overdue, to the principal only: Finanzas is not
--     delegable, so no permission opens it for an employee).
--   * The routing by permission, in one place. logistics_notice_perm(type) says
--     which permission opens each notice an employee can receive; the others
--     are never an employee's. It rules three things, so they cannot drift:
--       - who a notice is addressed to (the triggers use logistics_recipients);
--       - what the tab and Realtime show (a restrictive select policy on
--         notifications): taking a permission away hides its notices at once;
--       - what the dispatcher sends by email (claim_notifications closes the
--         rows of whoever lost the permission or was deactivated).
--   * The brokered notices (new request, accepted or rejected quote, offers)
--     now also go to the employees with `loads.view` (notify_brokered_staff).
--   * No new notification type, no new table: nothing to relax for another
--     profile. The principal sees what he saw, plus these two.
--
-- Revert: restore the previous bodies of notify_brokered_staff,
-- process_document_expiry, process_freight_due and claim_notifications (L7,
-- 20261229000200), drop the policy and the three functions below.

-- ---------------------------------------------------------------------------
-- Which permission opens each notice. '' means any active employee (they asked
-- for it themselves); null means never an employee's (the principal's alone, or
-- not Logística's at all). Compared by name, so a new enum value is never read
-- in the transaction that adds it.
-- ---------------------------------------------------------------------------
create function public.logistics_notice_perm(p_type public.notification_type)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_type::text
    when 'brokered_load_requested' then 'loads.view'
    when 'brokered_quote_approved' then 'loads.view'
    when 'brokered_quote_rejected' then 'loads.view'
    when 'offer_received' then 'loads.view'
    when 'counter_offer_received' then 'loads.view'
    when 'offer_accepted' then 'loads.view'
    when 'trip_confirmed_logistics' then 'trips.view'
    when 'incident_reported' then 'trips.view'
    when 'verification_pending' then 'directory.verify'
    when 'document_expiring' then 'directory.view'
    when 'margin_approval_decided' then ''
    else null
  end;
$$;

comment on function public.logistics_notice_perm(public.notification_type) is
  'The permission that opens a notice for an employee of Logística (L13): a key, '''' for any active employee, '
  'null when it is never an employee''s (margin approvals and overdue payments are the principal''s alone).';

revoke all on function public.logistics_notice_perm(public.notification_type) from public, anon;
grant execute on function public.logistics_notice_perm(public.notification_type) to authenticated, service_role;

-- Whether a notice may reach this employee now. Only for the policy below and
-- the dispatcher (as their owner): no API role calls it, so nobody asks about
-- another person's permissions.
create function public.logistics_notice_allowed(p_user_id uuid, p_type public.notification_type)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  -- Only about oneself (the policy) or from the dispatcher (the service role);
  -- no API role has the grant either.
  if p_user_id is distinct from (select auth.uid()) and (select auth.role()) is distinct from 'service_role' then
    raise exception 'logistics_notice_allowed answers only about the caller' using errcode = '42501';
  end if;
  return exists (
    select 1
    from public.logistics_staff s
    join public.profiles p on p.id = s.user_id and p.role = 'logistics_employee'
    where s.user_id = p_user_id
      and s.active
      and public.logistics_notice_perm(p_type) is not null
      and (
        public.logistics_notice_perm(p_type) = ''
        or exists (
          select 1 from public.logistics_permissions lp
          where lp.user_id = s.user_id and lp.perm = public.logistics_notice_perm(p_type)
        )
      )
  );
end;
$$;

revoke all on function public.logistics_notice_allowed(uuid, public.notification_type)
  from public, anon, authenticated, service_role;

-- The same for the caller, for the policy (it runs as the caller).
create function public.logistics_notice_visible(p_type public.notification_type)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.logistics_notice_allowed((select auth.uid()), p_type);
$$;

revoke all on function public.logistics_notice_visible(public.notification_type) from public, anon;
grant execute on function public.logistics_notice_visible(public.notification_type) to authenticated;

-- An employee reads only the notices of what their permissions open now. It
-- only narrows notifications_select_own (and the second factor ones): every
-- other role passes.
create policy notifications_select_employee_by_permission
on public.notifications
as restrictive
for select
to authenticated
using (
  coalesce((select public.auth_role()) <> 'logistics_employee', true)
  or (select public.logistics_notice_visible(type))
);

-- ---------------------------------------------------------------------------
-- The brokered notices also go to the employees who read loads. Same as
-- 20261211000200_logistics.sql, except for that.
-- ---------------------------------------------------------------------------
create or replace function public.notify_brokered_staff(p_type public.notification_type, p_data jsonb)
returns void
language sql
set search_path = ''
as $$
  insert into public.notifications (user_id, type, data)
  select r.u, p_type, p_data
  from (
    select p.id as u from public.profiles p where p.role = 'admin'
    union
    select l from public.logistics_recipients('loads.view') l
  ) r
  where r.u is distinct from (select auth.uid());
$$;

-- ---------------------------------------------------------------------------
-- Document about to expire: Logística is told too. Same as
-- 20261027010100_d16_document_requirements.sql, except that after the company
-- (and the operator) the principal and the employees with `directory.view`
-- get a notice that names the company and opens its file. A company that was
-- archived is not followed.
-- ---------------------------------------------------------------------------
-- ---------------------------------------------------------------------------
create or replace function public.process_document_expiry(p_thresholds integer[] default '{30,7}')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc record;
  v_ids uuid[];
  v_count integer := 0;
  v_data jsonb;
begin
  if cardinality(p_thresholds) is distinct from (
    select count(*) from unnest(p_thresholds) t where t between 1 and 365
  ) or cardinality(p_thresholds) = 0 then
    raise exception 'thresholds must be between 1 and 365 days' using errcode = '22023';
  end if;

  update public.documents
  set status = 'expired'
  where status = 'approved' and archived_at is null and expires_at <= now();

  with due as (
    insert into public.document_expiry_notices (document_id, threshold_days, expires_at)
    select d.id, t, d.expires_at
    from public.documents d
    cross join unnest(p_thresholds) t
    where d.status = 'approved'
      and d.archived_at is null
      and d.expires_at > now()
      and d.expires_at <= now() + make_interval(days => t)
    on conflict do nothing
    returning document_id
  )
  select coalesce(array_agg(distinct document_id), '{}') into v_ids from due;

  for v_doc in
    select d.id, d.company_id, d.owner_type, d.owner_id, d.expires_at, c.type as company_type,
           r.name as requirement_name,
           c.legal_name as company_name,
           c.archived_at is not null as company_archived,
           (d.expires_at at time zone 'America/Mexico_City')::date
             - (now() at time zone 'America/Mexico_City')::date as days_left,
           case d.owner_type
             when 'vehicle' then (select v.plate from public.vehicles v where v.id = d.owner_id)
             when 'operator' then (select o.full_name from public.operators o where o.id = d.owner_id)
           end as owner_label,
           case d.owner_type
             when 'vehicle' then (select v.business_unit_id from public.vehicles v where v.id = d.owner_id)
             when 'operator' then (select o.business_unit_id from public.operators o where o.id = d.owner_id)
           end as business_unit_id,
           (select o.profile_id from public.operators o
            where d.owner_type = 'operator' and o.id = d.owner_id) as operator_profile_id
    from public.documents d
    join public.companies c on c.id = d.company_id
    join public.document_requirements r on r.id = d.requirement_id
    where d.id = any (v_ids)
    order by d.id
  loop
    v_data := jsonb_strip_nulls(jsonb_build_object(
      'documentId', v_doc.id,
      'ownerType', v_doc.owner_type,
      'ownerId', v_doc.owner_id,
      'ownerLabel', v_doc.owner_label,
      'requirementName', v_doc.requirement_name,
      'expiresAt', v_doc.expires_at,
      'daysLeft', greatest(v_doc.days_left, 0)
    ));
    if v_doc.company_type = 'carrier' then
      perform public.notify_carrier_staff(v_doc.company_id, v_doc.business_unit_id, 'document_expiring', v_data);
    else
      perform public.notify_company(v_doc.company_id, 'shipper', 'document_expiring', v_data);
    end if;
    -- The operator, unless they are also a manager of the company (D13) and
    -- already got it.
    insert into public.notifications (user_id, type, data)
    select v_doc.operator_profile_id, 'document_expiring', v_data
    where v_doc.operator_profile_id is not null
      and not exists (
        select 1 from public.profiles p
        where p.id = v_doc.operator_profile_id and p.company_id = v_doc.company_id
          and p.role = public.staff_role_for_company_type(v_doc.company_type)
      );
    -- Logística (L13): the principal and the employees who see the Directorio.
    if not v_doc.company_archived then
      insert into public.notifications (user_id, type, data)
      select r.u, 'document_expiring',
             v_data || jsonb_build_object('companyId', v_doc.company_id, 'companyName', v_doc.company_name,
                                          'logistics', true)
      from public.logistics_recipients('directory.view') r(u);
    end if;
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Overdue payment: the principal is told too (Finanzas is his alone). Same as
-- 20261110030100_freight_ledger.sql, except for that notice.
-- ---------------------------------------------------------------------------
create or replace function public.process_freight_due()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := public.freight_today();
  v_overdue uuid[];
  v_held uuid[];
  v_row record;
  v_data jsonb;
begin
  with changed as (
    update public.freight_ledgers f
    set client_status = 'overdue'
    where f.client_status in ('pending', 'invoiced') and f.client_due_on < v_today
    returning f.id
  )
  select coalesce(array_agg(id), '{}') into v_overdue from changed;

  with changed as (
    update public.freight_ledgers f
    set carrier_status = 'on_hold'
    where f.carrier_status = 'pending' and f.carrier_due_on < v_today and f.client_status <> 'paid'
    returning f.id
  )
  select coalesce(array_agg(id), '{}') into v_held from changed;

  for v_row in
    select f.id, f.client_amount_cents - f.client_paid_cents as owed, f.client_due_on, t.shipper_company_id
    from public.freight_ledgers f
    join public.trips t on t.id = f.trip_id
    where f.id = any (v_overdue)
    order by f.id
  loop
    v_data := public.freight_notification_data(v_row.id, v_row.owed, jsonb_build_object('dueOn', v_row.client_due_on));
    perform public.notify_admins('freight_overdue', v_data);
    perform public.notify_company(v_row.shipper_company_id, 'shipper', 'freight_overdue', v_data);
    insert into public.notifications (user_id, type, data)
    select p.id, 'freight_overdue', v_data from public.profiles p where p.role = 'logistics';
  end loop;

  for v_row in
    select f.id, f.carrier_net_cents - f.carrier_paid_cents as owed, f.carrier_due_on, t.carrier_company_id,
           t.business_unit_id
    from public.freight_ledgers f
    join public.trips t on t.id = f.trip_id
    where f.id = any (v_held)
    order by f.id
  loop
    perform public.notify_carrier_staff(
      v_row.carrier_company_id, v_row.business_unit_id, 'freight_on_hold',
      public.freight_notification_data(v_row.id, v_row.owed, jsonb_build_object('dueOn', v_row.carrier_due_on))
    );
  end loop;

  return cardinality(v_overdue) + cardinality(v_held);
end;
$$;

-- ---------------------------------------------------------------------------
-- Taking the role of principal away also takes the notices of Logística that
-- were written for him (company files, payments, trips, margins, reviews): the
-- account may join a company next. Same as 20261211000200_logistics.sql, except
-- for the notices it deletes.
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_logistics(p_user_id uuid, p_on boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_role public.user_role;
begin
  if not public.is_admin() then
    raise exception 'only admins set the logistics role' using errcode = '42501';
  end if;
  if p_on is null then
    raise exception 'p_on is required' using errcode = '22023';
  end if;
  select * into v_profile from public.profiles where id = p_user_id for update;
  if not found then
    raise exception 'user not found' using errcode = 'P0002';
  end if;
  if p_on = (v_profile.role = 'logistics') then
    return;
  end if;

  if p_on then
    if v_profile.role not in ('shipper', 'manager', 'coordinator') then
      raise exception 'role % cannot be logistics', v_profile.role
        using errcode = '55000', detail = 'logistics_role_not_allowed';
    end if;
    if v_profile.company_id is not null
       or exists (select 1 from public.operators o where o.profile_id = v_profile.id) then
      raise exception 'logistics is only for an account without a company'
        using errcode = '55000', detail = 'logistics_has_company';
    end if;
    v_role := 'logistics';
    update public.profiles set role = v_role, role_before_logistics = v_profile.role where id = v_profile.id;
  else
    v_role := v_profile.role_before_logistics;
    update public.profiles set role = v_role, role_before_logistics = null where id = v_profile.id;
    -- The account may register or join a company next: it does not keep the
    -- notices with the clients' prices, the carriers' offers, the files of other
    -- companies or the payments (L13 adds the last two and the trip, margin and
    -- review notices).
    delete from public.notifications n
    where n.user_id = v_profile.id
      and (
        n.type::text in (
          'brokered_load_requested', 'brokered_quote_approved', 'brokered_quote_rejected',
          'trip_confirmed_logistics', 'incident_reported', 'margin_approval_requested',
          'margin_approval_decided', 'verification_pending', 'freight_overdue'
        )
        or n.data ->> 'brokered' = 'true'
        or n.data ->> 'logistics' = 'true'
      );
  end if;

  insert into public.audit_log (actor_id, action, table_name, record_id, old_data, new_data)
  values ((select auth.uid()), 'update', 'profiles', v_profile.id,
          jsonb_build_object('id', v_profile.id, 'role', v_profile.role),
          jsonb_build_object('id', v_profile.id, 'role', v_role));
end;
$$;

-- ---------------------------------------------------------------------------
-- The dispatcher sends nothing to who lost access after a notice was queued.
-- Same as 20261229000200_notifications_skip_inactive_staff.sql, except that the
-- test is the routing of every notice (logistics_notice_allowed) and not only
-- the trip ones.
-- ---------------------------------------------------------------------------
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

  -- L13: whoever lost access after a notice was queued gets nothing: the notice
  -- is closed, never delivered. An employee of Logística who was deactivated,
  -- or who no longer holds the permission that opens the notice (or for whom no
  -- permission does), is not sent it (it carries prices, routes, incident
  -- details or company files).
  update public.notifications n
  set dispatched_at = now(), dispatch_retry_at = null, dispatch_error = 'recipient_inactive'
  where n.id in (
    select s.id from public.notifications s
    join public.profiles pr on pr.id = s.user_id and pr.role = 'logistics_employee'
    where s.dispatched_at is null
      and not public.logistics_notice_allowed(s.user_id, s.type)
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
