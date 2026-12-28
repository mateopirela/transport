-- M1 · Pagos por autorizar (docs/plan-cierre-logistica.md).
--
-- A carrier asking for the quick pay now also tells the principal of Logística,
-- who authorizes payments (L-D2), not only the admins:
--   * request_quick_pay (D53, 20261206000200_collection_manager_only.sql) keeps
--     its rules and its notice to the admins; it adds the same notice
--     (`quick_pay_requested`, with the quick net and the fee) for the principal.
--   * Never an employee: Finanzas is not delegable. logistics_notice_perm
--     (L13) already answers null for this type, so no permission opens it for
--     an employee: the table stays as it is. The row is written for the
--     principal(s) alone, carries `logistics: true` (it goes when the role is
--     taken away, as the other notices of Logística) and links to the new view
--     of Finanzas (apps/web notificationHref).
--   * No new notification type and no new table.
--
-- Revert: restore request_quick_pay from 20261206000200_collection_manager_only.sql.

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
  v_data jsonb;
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

  v_data := public.freight_notification_data(v_ledger.id, v_ledger.carrier_net_cents - v_fee,
    jsonb_build_object('feeBps', v_fee_bps));
  perform public.notify_admins('quick_pay_requested', v_data);
  -- The principal of Logística decides it too (L-D2): his own row, never an
  -- employee's, whatever permission they hold.
  insert into public.notifications (user_id, type, data)
  select p.id, 'quick_pay_requested', v_data || jsonb_build_object('logistics', true)
  from public.profiles p
  where p.role = 'logistics';

  return jsonb_build_object(
    'feeBps', v_fee_bps, 'feeCents', v_fee, 'quickNetCents', v_ledger.carrier_net_cents - v_fee
  );
end;
$$;

revoke all on function public.request_quick_pay(uuid, integer) from public, anon;
grant execute on function public.request_quick_pay(uuid, integer) to authenticated;
