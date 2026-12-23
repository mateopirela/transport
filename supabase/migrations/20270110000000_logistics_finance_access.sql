-- M1b · Finanzas: registrar cobros y pagos, y acceso por empleado
-- (docs/plan-cierre-logistica.md M1b; M-D1 confirmed and L-D2 amended by JP on 2026-12-22).
--
--   * Four keys the principal may give an employee, none by default:
--       - finance.view       see Finanzas (every read of L10 and the inbox of M1);
--       - finance.record     record what clients paid and what carriers were paid;
--       - finance.expenses   write expenses, fixed costs and budgets;
--       - finance.authorize  approve or reject a quick pay.
--     The last three also ask for finance.view: alone they open nothing.
--   * One gate, logistics_finance_can(perm). It replaces
--     logistics_finance_allowed() (principal or admin), which is dropped: a
--     function left behind would fail instead of staying open.
--   * Recording a payment has one rule, freight_record_payment, with two doors:
--     admin_record_freight_payment (the admin, as before) and
--     logistics_record_freight_payment (the principal, or finance.record).
--   * Reads for that screen, and two that Finanzas took from trips and loads by
--     RLS, which an employee with finance.view alone does not read.
--   * The two notices of Finanzas follow the keys (logistics_notice_perm).
--
-- Not delegated, as before: the team, the minimum margin and its approvals.
-- Unchanged: the second factor (has_logistics_permission asks for aal2).
--
-- Revert: delete the finance.* rows of logistics_permissions (nobody but the
-- principal and the admin passes the gate then).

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

-- ---------------------------------------------------------------------------
-- 1. The keys
-- ---------------------------------------------------------------------------
alter table public.logistics_permission_keys drop constraint logistics_permission_keys_tab;
alter table public.logistics_permission_keys add constraint logistics_permission_keys_tab
  check (tab in ('home', 'loads', 'trips', 'directory', 'finance', 'notifications'));

insert into public.logistics_permission_keys (perm, tab, description) values
  ('finance.view', 'finance', 'See Finanzas: income, costs, margins, receivables, payables, payments and reports'),
  ('finance.record', 'finance', 'Record what clients paid and what carriers were paid (needs finance.view)'),
  ('finance.expenses', 'finance', 'Write expenses, fixed costs and budgets (needs finance.view)'),
  ('finance.authorize', 'finance', 'Approve or reject a quick pay (needs finance.view)');

comment on table public.logistics_permission_keys is
  'Every permission the principal of Logística can give an employee (L1, M1b). Not delegable, so absent: team '
  'administration, inviting employees and approving a margin below the minimum.';

-- The keys of Finanzas come with finance.view, so what is stored is what opens.
select pg_temp.patch_function('public.set_logistics_employee_permissions(uuid,text[])',
  $f$from unnest(p_perms) x where x is not null;$f$,
  $t$from (
    select unnest(p_perms)
    union all
    -- M1b: a key of Finanzas comes with finance.view.
    select 'finance.view' where p_perms && array['finance.record', 'finance.expenses', 'finance.authorize']
  ) given (x) where x is not null;$t$, 1);

-- ---------------------------------------------------------------------------
-- 2. The gate
-- ---------------------------------------------------------------------------
-- Logística alone: the principal, or an employee with finance.view and the key.
create function public.logistics_finance_permitted(p_perm text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select public.is_logistics()
      or (public.has_logistics_permission('finance.view') and public.has_logistics_permission(p_perm));
$$;

comment on function public.logistics_finance_permitted(text) is
  'The principal of Logística, or an active employee (aal2) with finance.view and the key asked for (M1b).';

revoke all on function public.logistics_finance_permitted(text) from public, anon;
grant execute on function public.logistics_finance_permitted(text) to authenticated;

-- The same, and the admin of the platform.
create function public.logistics_finance_can(p_perm text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select public.is_admin() or public.logistics_finance_permitted(p_perm);
$$;

comment on function public.logistics_finance_can(text) is
  'The admin, or who logistics_finance_permitted lets through (M1b): the gate of every function and table of Finanzas.';

revoke all on function public.logistics_finance_can(text) from public, anon;
grant execute on function public.logistics_finance_can(text) to authenticated;

alter policy finance_expenses_select on public.finance_expenses
  using ((select public.logistics_finance_can('finance.view')));
alter policy finance_fixed_costs_select on public.finance_fixed_costs
  using ((select public.logistics_finance_can('finance.view')));
alter policy finance_budgets_select on public.finance_budgets
  using ((select public.logistics_finance_can('finance.view')));

comment on table public.finance_expenses is
  'Costs of the platform (L10): accrual by spent_on (or the delivery month of its trip), cash by paid_on. '
  'Read by the admin, the principal of Logística and employees with finance.view.';
comment on table public.finance_fixed_costs is
  'Recurring monthly costs (L10): accrued and paid in each month of their period. '
  'Read by the admin, the principal of Logística and employees with finance.view.';
comment on table public.finance_budgets is
  'Monthly budget per cost type, or the revenue target (L10). '
  'Read by the admin, the principal of Logística and employees with finance.view.';

-- Every function that asked for the principal or the admin, with the key it asks for now.
do $$
declare
  r record;
begin
  for r in
    select f, 'finance.view' as perm from unnest(array[
      'finance_expenses_accrued()', 'logistics_finance_accrual(date,date)', 'logistics_finance_cashflow(date,date)',
      'logistics_finance_open_items(text)', 'logistics_finance_trip_margins(date,date)',
      'logistics_finance_budget_vs_actual(date)']) f
    union all
    select f, 'finance.expenses' from unnest(array[
      'logistics_add_expense(date,bigint,text,text,uuid,date)',
      'logistics_update_expense(uuid,date,bigint,text,text,uuid,date)', 'logistics_delete_expense(uuid)',
      'logistics_add_fixed_cost(text,text,bigint,date,date)',
      'logistics_update_fixed_cost(uuid,text,text,bigint,date,date)',
      'logistics_set_budget(date,text,bigint)', 'logistics_delete_budget(date,text)']) f
    union all
    select f, 'finance.authorize' from unnest(array[
      'freight_approve_quick_pay(uuid,boolean)', 'freight_reject_quick_pay(uuid,text)']) f
  loop
    perform pg_temp.patch_function(('public.' || r.f)::regprocedure, 'public.logistics_finance_allowed()',
      format('public.logistics_finance_can(%L)', r.perm), 1);
    perform pg_temp.patch_function(('public.' || r.f)::regprocedure, 'only the principal of Logística',
      'only Logística with ' || r.perm, 1);
  end loop;

  -- The doors of the payments to authorize: Logística's, never the admin's (he has his own).
  for r in
    select f, 'finance.view' as perm from unnest(array['logistics_payment_inbox()', 'logistics_quick_pay_exposure()']) f
    union all
    select f, 'finance.authorize' from unnest(array[
      'logistics_approve_quick_pay(uuid,boolean)', 'logistics_reject_quick_pay(uuid,text)']) f
  loop
    perform pg_temp.patch_function(('public.' || r.f)::regprocedure, 'if not public.is_logistics() then',
      format('if not public.logistics_finance_permitted(%L) then', r.perm), 1);
    perform pg_temp.patch_function(('public.' || r.f)::regprocedure, 'only the principal of Logística',
      'only Logística with ' || r.perm, 1);
  end loop;

  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname <> 'logistics_finance_allowed'
      and p.prosrc like '%logistics_finance_allowed%'
  ) then
    raise exception 'a function still asks logistics_finance_allowed()';
  end if;
end;
$$;

drop function public.logistics_finance_allowed();

-- ---------------------------------------------------------------------------
-- 3. Recording a payment: one rule, two doors
-- ---------------------------------------------------------------------------
-- The body of admin_record_freight_payment (20261110173100_freight_carrier_payment_gate.sql)
-- as it was, except who may (the two callers decide; it asks again, so it holds
-- even if a grant is ever widened). Nobody calls it directly. The triggers of
-- freight_payments and freight_ledgers audit it with who recorded it.
create function public.freight_record_payment(
  p_trip_id uuid,
  p_direction public.freight_payment_direction,
  p_amount_cents bigint,
  p_paid_on date,
  p_spei_reference text,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ledger public.freight_ledgers;
  v_trip public.trips;
  v_reference text := upper(regexp_replace(coalesce(p_spei_reference, ''), '\s', '', 'g'));
  v_note text := nullif(btrim(p_note), '');
  v_existing public.freight_payments;
  v_payment_id uuid;
  v_client boolean := p_direction = 'client_to_fulmis';
  v_owed bigint;
begin
  if not public.logistics_finance_can('finance.record') then
    raise exception 'only Logística with finance.record or an admin records freight payments' using errcode = '42501';
  end if;
  if p_direction is null or p_amount_cents is null or p_amount_cents <= 0 then
    raise exception 'a direction and a positive amount are required' using errcode = '22023';
  end if;
  if v_reference !~ '^[A-Z0-9]{1,30}$' then
    raise exception 'the SPEI reference must have 1 to 30 letters and digits' using errcode = '22023';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'the note is too long' using errcode = '22023';
  end if;

  select * into v_ledger from public.freight_ledgers where trip_id = p_trip_id for update;
  if not found then
    raise exception 'trip not found' using errcode = 'P0002';
  end if;
  select * into v_trip from public.trips where id = p_trip_id;
  if p_paid_on is null or p_paid_on > public.freight_today()
     or p_paid_on < (v_trip.created_at at time zone 'America/Mexico_City')::date then
    raise exception 'the payment date must be between the trip creation and today' using errcode = '22023';
  end if;

  -- Same reference again: the same payment (a retry) or a mistake.
  select * into v_existing from public.freight_payments
  where direction = p_direction and spei_reference = v_reference;
  if found then
    if v_existing.ledger_id = v_ledger.id and v_existing.amount_cents = p_amount_cents
       and v_existing.paid_on = p_paid_on then
      return v_existing.id;
    end if;
    raise exception 'this SPEI reference was already recorded' using errcode = '23505';
  end if;

  if v_ledger.client_status = 'cancelled' then
    raise exception 'the trip was cancelled' using errcode = '55000';
  end if;
  if not v_client and v_ledger.carrier_status = 'quick_pay_requested' then
    raise exception 'a quick pay request is pending: approve or reject it first' using errcode = '55000';
  end if;
  -- D33-E1: Fulmis pays the carrier once the client paid; before that, only
  -- with an approved quick pay (D38).
  if not v_client and v_ledger.client_status <> 'paid' and v_ledger.quick_pay_approved_at is null then
    raise exception 'the client has not paid this trip yet' using errcode = '55000';
  end if;
  if v_client then
    v_owed := v_ledger.client_amount_cents - v_ledger.client_paid_cents;
  else
    v_owed := v_ledger.carrier_net_cents - v_ledger.carrier_paid_cents
      - case when v_ledger.quick_pay_approved_at is not null then v_ledger.quick_pay_fee_cents else 0 end;
  end if;
  if v_owed = 0 then
    raise exception 'this side is already paid' using errcode = '55000';
  end if;
  if p_amount_cents > v_owed then
    raise exception 'the payment is more than what is owed' using errcode = '22023';
  end if;

  insert into public.freight_payments (ledger_id, direction, amount_cents, paid_on, spei_reference, note, recorded_by)
  values (v_ledger.id, p_direction, p_amount_cents, p_paid_on, v_reference, v_note, (select auth.uid()))
  returning id into v_payment_id;

  if v_client then
    update public.freight_ledgers
    set client_paid_cents = client_paid_cents + p_amount_cents,
        client_status = case when p_amount_cents = v_owed then 'paid' else client_status end,
        carrier_status = case
          when p_amount_cents = v_owed and carrier_status in ('pending', 'on_hold', 'quick_pay_requested')
            then 'scheduled'
          else carrier_status
        end,
        -- A pending quick pay request is withdrawn: the client paid first.
        quick_pay_fee_bps = case when p_amount_cents = v_owed and carrier_status = 'quick_pay_requested'
                                 then null else quick_pay_fee_bps end,
        quick_pay_fee_cents = case when p_amount_cents = v_owed and carrier_status = 'quick_pay_requested'
                                   then null else quick_pay_fee_cents end,
        quick_pay_requested_at = case when p_amount_cents = v_owed and carrier_status = 'quick_pay_requested'
                                      then null else quick_pay_requested_at end,
        quick_pay_requested_by = case when p_amount_cents = v_owed and carrier_status = 'quick_pay_requested'
                                      then null else quick_pay_requested_by end
    where id = v_ledger.id;
    perform public.notify_company(
      v_trip.shipper_company_id, 'shipper', 'freight_payment_received',
      public.freight_notification_data(v_ledger.id, p_amount_cents,
        jsonb_build_object('direction', p_direction, 'paidOn', p_paid_on))
    );
  else
    update public.freight_ledgers
    set carrier_paid_cents = carrier_paid_cents + p_amount_cents,
        carrier_status = case when p_amount_cents = v_owed then 'paid' else carrier_status end
    where id = v_ledger.id;
    perform public.notify_carrier_staff(
      v_trip.carrier_company_id, v_trip.business_unit_id, 'freight_payment_received',
      public.freight_notification_data(v_ledger.id, p_amount_cents,
        jsonb_build_object('direction', p_direction, 'paidOn', p_paid_on))
    );
  end if;

  return v_payment_id;
end;
$$;

revoke all on function public.freight_record_payment(
  uuid, public.freight_payment_direction, bigint, date, text, text
) from public, anon, authenticated, service_role;

-- Admins only, as before; the rule lives in freight_record_payment.
create or replace function public.admin_record_freight_payment(
  p_trip_id uuid,
  p_direction public.freight_payment_direction,
  p_amount_cents bigint,
  p_paid_on date,
  p_spei_reference text,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'only admins record freight payments' using errcode = '42501';
  end if;
  return public.freight_record_payment(p_trip_id, p_direction, p_amount_cents, p_paid_on, p_spei_reference, p_note);
end;
$$;

-- The principal of Logística, or an employee with finance.record. The admin
-- does not come through here (he has admin_record_freight_payment).
create function public.logistics_record_freight_payment(
  p_trip_id uuid,
  p_direction public.freight_payment_direction,
  p_amount_cents bigint,
  p_paid_on date,
  p_spei_reference text,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.logistics_finance_permitted('finance.record') then
    raise exception 'only Logística with finance.record records freight payments' using errcode = '42501';
  end if;
  return public.freight_record_payment(p_trip_id, p_direction, p_amount_cents, p_paid_on, p_spei_reference, p_note);
end;
$$;

revoke all on function public.logistics_record_freight_payment(
  uuid, public.freight_payment_direction, bigint, date, text, text
) from public, anon;
grant execute on function public.logistics_record_freight_payment(
  uuid, public.freight_payment_direction, bigint, date, text, text
) to authenticated;

comment on table public.freight_payments is
  'SPEI payments of the freight (I3): from the client to Fulmis or from Fulmis to the carrier. Recorded by the admin '
  'or by Logística with finance.record (M1b). The table is read by admins only; Logística reads logistics_finance_payments.';

-- ---------------------------------------------------------------------------
-- 4. What the screen of collections and payments reads
-- ---------------------------------------------------------------------------
-- The sides of each trip that take a payment today, as freight_record_payment
-- would accept it: what a client still owes, and what a carrier is owed once
-- the client paid or its quick pay was approved. Overdue first. `total` counts
-- them all, whatever the page.
create function public.logistics_finance_recordable(
  p_search text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  direction public.freight_payment_direction,
  trip_id uuid,
  counterparty_name text,
  origin_city text,
  destination_city text,
  owed_cents bigint,
  due_on date,
  delivered_at timestamptz,
  trip_created_on date,
  total bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_search text := nullif(btrim(p_search), '');
begin
  if not public.logistics_finance_permitted('finance.record') then
    raise exception 'only Logística with finance.record records freight payments' using errcode = '42501';
  end if;
  return query
  with sides as (
    select 'client_to_fulmis'::public.freight_payment_direction as direction, f.trip_id, t.shipper_company_id as company_id,
           (f.client_amount_cents - f.client_paid_cents)::bigint as owed, f.client_due_on as due_on
    from public.freight_ledgers f
    join public.trips t on t.id = f.trip_id
    where f.client_status <> 'cancelled'
    union all
    select 'fulmis_to_carrier', f.trip_id, t.carrier_company_id,
           (f.carrier_net_cents - f.carrier_paid_cents
             - case when f.quick_pay_approved_at is not null then f.quick_pay_fee_cents else 0 end)::bigint,
           f.carrier_due_on
    from public.freight_ledgers f
    join public.trips t on t.id = f.trip_id
    where f.client_status <> 'cancelled'
      and f.carrier_status <> 'quick_pay_requested'
      and (f.client_status = 'paid' or f.quick_pay_approved_at is not null)
  )
  select s.direction, s.trip_id, c.legal_name, l.origin_city, l.destination_city, s.owed, s.due_on, t.delivered_at,
         (t.created_at at time zone 'America/Mexico_City')::date,
         count(*) over ()
  from sides s
  join public.trips t on t.id = s.trip_id
  join public.loads l on l.id = t.load_id
  join public.companies c on c.id = s.company_id
  where s.owed > 0
    and (
      v_search is null
      or position(lower(v_search) in lower(concat_ws(' ', c.legal_name, l.origin_city, l.destination_city))) > 0
      or s.trip_id::text like lower(v_search) || '%'
    )
  order by s.due_on nulls last, t.created_at desc, s.trip_id, s.direction
  limit least(greatest(coalesce(p_limit, 50), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

revoke all on function public.logistics_finance_recordable(text, integer, integer) from public, anon;
grant execute on function public.logistics_finance_recordable(text, integer, integer) to authenticated;

-- The payments already recorded, newest first, with who recorded each one.
create function public.logistics_finance_payments(p_limit integer default 50, p_offset integer default 0)
returns table (
  payment_id uuid,
  direction public.freight_payment_direction,
  trip_id uuid,
  counterparty_name text,
  origin_city text,
  destination_city text,
  amount_cents bigint,
  paid_on date,
  spei_reference text,
  note text,
  recorded_by_name text,
  recorded_at timestamptz,
  total bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.logistics_finance_permitted('finance.view') then
    raise exception 'only Logística with finance.view reads Finanzas' using errcode = '42501';
  end if;
  return query
  select p.id, p.direction, t.id, c.legal_name, l.origin_city, l.destination_city, p.amount_cents, p.paid_on,
         p.spei_reference, p.note, r.full_name, p.created_at, count(*) over ()
  from public.freight_payments p
  join public.freight_ledgers f on f.id = p.ledger_id
  join public.trips t on t.id = f.trip_id
  join public.loads l on l.id = t.load_id
  join public.companies c
    on c.id = case p.direction when 'client_to_fulmis' then t.shipper_company_id else t.carrier_company_id end
  left join public.profiles r on r.id = p.recorded_by
  order by p.created_at desc, p.id
  limit least(greatest(coalesce(p_limit, 50), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

revoke all on function public.logistics_finance_payments(integer, integer) from public, anon;
grant execute on function public.logistics_finance_payments(integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. What Finanzas read straight from trips and loads
-- ---------------------------------------------------------------------------
-- RLS gives those rows to the principal, not to an employee with finance.view
-- alone: the reports would have said zero deliveries. Same rows (brokered loads
-- only) and only the columns the screen used.
create function public.logistics_finance_trip_options()
returns table (trip_id uuid, origin_city text, destination_city text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.logistics_finance_permitted('finance.view') then
    raise exception 'only Logística with finance.view reads Finanzas' using errcode = '42501';
  end if;
  return query
  select t.id, l.origin_city, l.destination_city, t.created_at
  from public.trips t
  join public.loads l on l.id = t.load_id and l.brokered
  order by t.created_at desc, t.id
  limit 100;
end;
$$;

revoke all on function public.logistics_finance_trip_options() from public, anon;
grant execute on function public.logistics_finance_trip_options() to authenticated;

-- Deliveries and cancellations whose date falls in the months of the range:
-- `trip` rows, and `load` rows for a load cancelled before it had a trip.
create function public.logistics_finance_outcomes(p_from date, p_to date)
returns table (kind text, delivered_at timestamptz, cancelled_at timestamptz, reason_code text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_from timestamptz;
  v_to timestamptz;
begin
  if not public.logistics_finance_permitted('finance.view') then
    raise exception 'only Logística with finance.view reads Finanzas' using errcode = '42501';
  end if;
  select min(m)::timestamp at time zone 'America/Mexico_City',
         (max(m) + interval '1 month')::timestamp at time zone 'America/Mexico_City'
  into v_from, v_to
  from public.finance_range_months(p_from, p_to) m;
  return query
  select o.kind, o.delivered_at, o.cancelled_at, o.reason_code
  from (
    select 'trip'::text as kind, t.id, t.delivered_at, t.cancelled_at, t.cancellation_reason_code::text as reason_code
    from public.trips t
    join public.loads l on l.id = t.load_id and l.brokered
    where (t.delivered_at >= v_from and t.delivered_at < v_to)
       or (t.cancelled_at >= v_from and t.cancelled_at < v_to)
    union all
    select 'load', l.id, null, l.cancelled_at, null
    from public.loads l
    where l.brokered and l.cancelled_at >= v_from and l.cancelled_at < v_to
      and not exists (select 1 from public.trips t where t.load_id = l.id)
  ) o
  order by o.kind, o.id;
end;
$$;

revoke all on function public.logistics_finance_outcomes(date, date) from public, anon;
grant execute on function public.logistics_finance_outcomes(date, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. The notices of Finanzas follow the keys: the overdue payment goes to who
-- sees Finanzas, the quick pay request to who decides it. The policy over
-- notifications and the dispatcher read the same table, so taking the key away
-- hides the notices and stops the e-mail and the push.
-- ---------------------------------------------------------------------------
select pg_temp.patch_function('public.logistics_notice_perm(public.notification_type)',
  $f$when 'margin_approval_decided' then ''$f$,
  $t$when 'freight_overdue' then 'finance.view'
    when 'quick_pay_requested' then 'finance.authorize'
    when 'margin_approval_decided' then ''$t$, 1);

comment on function public.logistics_notice_perm(public.notification_type) is
  'The permission that opens a notice for an employee of Logística (L13): a key, '''' for any active employee, '
  'null when it is never an employee''s (the margin approvals to decide are the principal''s alone).';

-- A key of Finanzas opens nothing without finance.view, a notice neither: the
-- same in who reads or is sent one, and in who gets it.
select pg_temp.patch_function('public.logistics_notice_allowed(uuid,public.notification_type)',
  $f$where lp.user_id = s.user_id and lp.perm = public.logistics_notice_perm(p_type)
        )$f$,
  $t$where lp.user_id = s.user_id and lp.perm = public.logistics_notice_perm(p_type)
            and (lp.perm not like 'finance.%' or exists (
              select 1 from public.logistics_permissions v
              where v.user_id = s.user_id and v.perm = 'finance.view'
            ))
        )$t$, 1);
select pg_temp.patch_function('public.logistics_recipients(text)',
  $f$where s.active;$f$,
  $t$where s.active
    and (p_perm not like 'finance.%' or exists (
      select 1 from public.logistics_permissions v where v.user_id = s.user_id and v.perm = 'finance.view'
    ));$t$, 1);

select pg_temp.patch_function('public.process_freight_due()',
  $f$select p.id, 'freight_overdue', v_data from public.profiles p where p.role = 'logistics';$f$,
  $t$select r.u, 'freight_overdue', v_data from public.logistics_recipients('finance.view') r(u);$t$, 1);

select pg_temp.patch_function('public.request_quick_pay(uuid,integer)',
  $f$select p.id, 'quick_pay_requested', v_data || jsonb_build_object('logistics', true)
  from public.profiles p
  where p.role = 'logistics';$f$,
  $t$select r.u, 'quick_pay_requested', v_data || jsonb_build_object('logistics', true)
  from public.logistics_recipients('finance.authorize') r(u);$t$, 1);
select pg_temp.patch_function('public.request_quick_pay(uuid,integer)',
  $f$-- The principal of Logística decides it too (L-D2): his own row, never an
  -- employee's, whatever permission they hold.$f$,
  $t$-- The principal of Logística and who holds finance.authorize decide it too (M1b).$t$, 1);

-- ---------------------------------------------------------------------------
-- 7. The history the principal reads of an employee (L3): what they did with
-- the money has its own filter.
-- ---------------------------------------------------------------------------
select pg_temp.patch_function('public.logistics_activity_category(text,jsonb,jsonb)',
  $f$when p_table in ('companies', 'directory_views', 'carrier_publishing_holds') then 'directory'$f$,
  $t$when p_table in ('companies', 'directory_views', 'carrier_publishing_holds') then 'directory'
    when p_table in ('freight_payments', 'freight_ledgers', 'finance_expenses', 'finance_fixed_costs',
                     'finance_budgets') then 'finance'$t$, 1);
select pg_temp.patch_function('public.logistics_employee_activity(uuid,text,integer,timestamptz,uuid)',
  $f$'directory', 'operation', 'other')$f$, $t$'directory', 'operation', 'finance', 'other')$t$, 1);
select pg_temp.patch_function('public.logistics_activity_detail(jsonb)',
  $f$'active', 'permissions', 'owner_type', 'rejection_reason', 'view'$f$,
  $t$'active', 'permissions', 'owner_type', 'rejection_reason', 'view', 'direction', 'spei_reference'$t$, 1);
