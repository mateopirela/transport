-- T1 · Cobranza only for the Gerente (D53, amends D34-E1; plan-ajustes.md §2, T1).
--   The Coordinador stops reading and writing everything of the carrier's
--   collection, in Postgres and not only on the screens. Until now a
--   Coordinador of the trip's business unit had the same access as the
--   Gerente. Every path is closed here:
--
--     1. freight_invoices_select_carrier (and with it the files of the
--        `invoices` bucket, whose policy reads the table through RLS);
--     2. freight_invoice_uploader_allowed (uploading the carrier's CFDI
--        through validate-carrier-cfdi);
--     3. carrier_freight_ledger() (freight_ledgers and freight_payments have
--        no carrier policy: this function is the only read);
--     4. request_quick_pay();
--     5. carrier_quick_pay_fee_bps();
--     6. the collection notifications (payment received, payment on hold,
--        quick pay approved or rejected): notify_carrier_staff sends them to
--        the managers only, and a Coordinador no longer reads the ones
--        already delivered.
--
--   Nothing changes for the Gerente, the client, the operator or the admin,
--   nor for the other carrier notifications. D19 is untouched: the
--   Coordinador keeps the trips, negotiations and fleet of their units.
--
--   Lock order: unchanged (the trip shared, then its ledger).

-- ---------------------------------------------------------------------------
-- 1. Invoices: the carrier's CFDI to Fulmis, read by its Gerente only
-- ---------------------------------------------------------------------------

-- Same as I5 (20261110080000_freight_invoices.sql), except the Coordinador
-- of the trip's business unit is out (D53). Still never the operator.
drop policy freight_invoices_select_carrier on public.freight_invoices;
create policy freight_invoices_select_carrier
on public.freight_invoices
for select
to authenticated
using (
  direction = 'carrier_to_fulmis'
  and exists (
    select 1 from public.trips t
    where t.id = freight_invoices.trip_id
      and t.carrier_company_id = (select public.auth_fleet_company_id())
  )
);

-- ---------------------------------------------------------------------------
-- 2. Uploading the carrier's CFDI
-- ---------------------------------------------------------------------------

-- Same as I5 (20261110080000_freight_invoices.sql), except the carrier's
-- CFDI to Fulmis is uploaded by the Gerente of the trip's carrier only (D53).
create or replace function public.freight_invoice_uploader_allowed(
  p_user_id uuid,
  p_trip public.trips,
  p_direction public.freight_invoice_direction
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case p_direction
    when 'fulmis_to_client' then exists (
      select 1 from public.profiles p where p.id = p_user_id and p.role = 'admin'
    )
    else exists (
      select 1
      from public.profiles p
      join public.companies c on c.id = p.company_id and c.type = 'carrier' and c.archived_at is null
      where p.id = p_user_id
        and c.id = p_trip.carrier_company_id
        and p.role = 'manager'
    )
  end;
$$;

revoke all on function public.freight_invoice_uploader_allowed(uuid, public.trips, public.freight_invoice_direction)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. The carrier's ledger
-- ---------------------------------------------------------------------------

-- Same as I4 (20261110100100_quick_pay.sql), except only the Gerente of the
-- carrier gets rows (D53): a Coordinador gets none, like anyone else. Same
-- columns.
create or replace function public.carrier_freight_ledger()
returns table (
  ledger_id uuid,
  trip_id uuid,
  load_id uuid,
  business_unit_id uuid,
  origin_city text,
  destination_city text,
  trip_status public.trip_status,
  delivered_at timestamptz,
  trip_created_at timestamptz,
  freight_cents bigint,
  commission_bps integer,
  commission_cents bigint,
  net_cents bigint,
  due_on date,
  status public.freight_carrier_status,
  paid_cents bigint,
  pending_cents bigint,
  payments jsonb,
  quick_pay_fee_bps integer,
  quick_pay_fee_cents bigint,
  quick_pay_net_cents bigint,
  quick_pay_requested_at timestamptz,
  quick_pay_approved_at timestamptz,
  quick_pay_rejected_at timestamptz,
  quick_pay_rejection_reason text,
  quick_pay_blocker text
)
language sql
stable
security definer
set search_path = ''
as $$
  select f.id, t.id, t.load_id, t.business_unit_id, l.origin_city, l.destination_city, t.status, t.delivered_at, t.created_at,
         f.commission_cents + f.carrier_net_cents, f.commission_bps, f.commission_cents, f.carrier_net_cents,
         f.carrier_due_on,
         public.freight_effective_carrier_status(f.carrier_status, f.carrier_due_on, f.client_status),
         f.carrier_paid_cents,
         f.carrier_net_cents - f.carrier_paid_cents
           - case when f.quick_pay_approved_at is not null then f.quick_pay_fee_cents else 0 end,
         coalesce((
           select jsonb_agg(jsonb_build_object(
             'amountCents', p.amount_cents, 'paidOn', p.paid_on, 'speiReference', p.spei_reference
           ) order by p.paid_on, p.created_at)
           from public.freight_payments p
           where p.ledger_id = f.id and p.direction = 'fulmis_to_carrier'
         ), '[]'::jsonb),
         f.quick_pay_fee_bps, f.quick_pay_fee_cents, f.carrier_net_cents - f.quick_pay_fee_cents,
         f.quick_pay_requested_at, f.quick_pay_approved_at, f.quick_pay_rejected_at, f.quick_pay_rejection_reason,
         public.freight_quick_pay_blocker(t, f)
  from public.freight_ledgers f
  join public.trips t on t.id = f.trip_id
  join public.loads l on l.id = t.load_id
  where t.carrier_company_id = public.auth_fleet_company_id()
    and f.carrier_status <> 'cancelled'
  order by f.carrier_due_on nulls last, t.created_at desc, f.id;
$$;

revoke all on function public.carrier_freight_ledger() from public, anon;
grant execute on function public.carrier_freight_ledger() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. and 5. Quick pay
-- ---------------------------------------------------------------------------

-- Same as I4 (20261110100100_quick_pay.sql), except only the Gerente of a
-- carrier (and the admins) reads the fee (D53).
create or replace function public.carrier_quick_pay_fee_bps()
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if public.auth_fleet_company_id() is null and not public.is_admin() then
    raise exception 'only the carrier manager reads the quick pay fee' using errcode = '42501';
  end if;
  return public.freight_quick_pay_fee_bps();
end;
$$;

revoke all on function public.carrier_quick_pay_fee_bps() from public, anon;
grant execute on function public.carrier_quick_pay_fee_bps() to authenticated;

-- Same as I4 (20261110100100_quick_pay.sql), except only the Gerente of the
-- trip's carrier asks for it (D53): a Coordinador of its business unit gets
-- 42501, like anyone else.
create or replace function public.request_quick_pay(p_trip_id uuid, p_fee_bps integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trip public.trips;
  v_ledger public.freight_ledgers;
  v_blocker text;
  v_fee_bps integer;
  v_fee bigint;
begin
  -- The trip first (shared, as I3 and I5).
  select * into v_trip from public.trips where id = p_trip_id for share;
  -- coalesce: for anyone but the Gerente the helper gives null, and
  -- `not null` would let them through.
  if not found
     or not coalesce(v_trip.carrier_company_id = public.auth_fleet_company_id(), false) then
    raise exception 'trip not available' using errcode = '42501';
  end if;
  select * into v_ledger from public.freight_ledgers where trip_id = v_trip.id for update;
  if not found then
    raise exception 'trip not available' using errcode = '42501';
  end if;

  v_blocker := public.freight_quick_pay_blocker(v_trip, v_ledger);
  if v_blocker is not null then
    raise exception 'quick pay not available' using errcode = '55000', detail = v_blocker;
  end if;
  v_fee_bps := public.freight_quick_pay_fee_bps();
  if p_fee_bps is distinct from v_fee_bps then
    raise exception 'the quick pay fee changed' using errcode = '55000', detail = 'fee_changed';
  end if;
  v_fee := public.freight_commission_cents(v_ledger.carrier_net_cents, v_fee_bps);

  update public.freight_ledgers
  set carrier_status = 'quick_pay_requested',
      quick_pay_fee_bps = v_fee_bps,
      quick_pay_fee_cents = v_fee,
      quick_pay_requested_at = now(),
      quick_pay_requested_by = (select auth.uid()),
      quick_pay_approved_at = null,
      quick_pay_approved_by = null,
      quick_pay_rejected_at = null,
      quick_pay_rejection_reason = null
  where id = v_ledger.id;

  perform public.notify_admins(
    'quick_pay_requested',
    public.freight_notification_data(v_ledger.id, v_ledger.carrier_net_cents - v_fee,
      jsonb_build_object('feeBps', v_fee_bps))
  );

  return jsonb_build_object(
    'feeBps', v_fee_bps, 'feeCents', v_fee, 'quickNetCents', v_ledger.carrier_net_cents - v_fee
  );
end;
$$;

revoke all on function public.request_quick_pay(uuid, integer) from public, anon;
grant execute on function public.request_quick_pay(uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Collection notifications
-- ---------------------------------------------------------------------------

-- The notifications of the collection (I3, I4): amounts paid, held or owed
-- and the quick pay. By name, so a new enum value is never read in the
-- transaction that adds it. Mirror: COLLECTION_NOTIFICATION_TYPES in
-- @transport/shared.
create function public.is_collection_notification(p_type public.notification_type)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_type::text in (
    'freight_payment_received', 'freight_overdue', 'freight_on_hold',
    'quick_pay_requested', 'quick_pay_approved', 'quick_pay_rejected'
  );
$$;

revoke all on function public.is_collection_notification(public.notification_type) from public, anon;
grant execute on function public.is_collection_notification(public.notification_type) to authenticated, service_role;

-- Same as G1a.2 (20261026020200_business_unit_rpcs.sql), except a collection
-- notification goes to the managers of the company only (D53): the
-- coordinators of the business unit are skipped for those types, whatever
-- the caller passes. Every other notification is sent as before. One place,
-- so admin_record_freight_payment, process_freight_due and the quick pay
-- RPCs need no change.
create or replace function public.notify_carrier_staff(
  p_company_id uuid,
  p_business_unit_id uuid,
  p_type public.notification_type,
  p_data jsonb
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform public.notify_company(p_company_id, 'manager', p_type, p_data);
  if p_business_unit_id is not null and not public.is_collection_notification(p_type) then
    perform public.notify_business_unit_coordinators(p_business_unit_id, p_type, p_data);
  end if;
end;
$$;

revoke all on function public.notify_carrier_staff(uuid, uuid, public.notification_type, jsonb)
  from public, anon, authenticated;

-- The collection notifications a Coordinador already received (they carry
-- amounts) stop being readable, in the table and through Realtime. The rows
-- stay. Restrictive: it only narrows notifications_select_own.
create policy notifications_collection_not_for_coordinators
on public.notifications
as restrictive
for select
to authenticated
using (
  not (
    public.is_collection_notification(type)
    and (select public.auth_role()) = 'coordinator'
  )
);
