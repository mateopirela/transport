-- O1 · Correcting a collection or a payment recorded by mistake
-- (docs/decisiones.md, O-D1 to O-D6).
--
--   * freight_payment_reversals: one row per corrected payment, with its reason,
--     who corrected it and when. The payment itself is never edited nor deleted,
--     and a correction is final: the right payment is recorded again.
--   * reverse_freight_payment(payment, reason): the principal of Logística or the
--     admin, never an employee whatever keys they hold. In one transaction, with
--     the ledger locked: it takes the amount out of the side, puts the statuses
--     back and tells who was told of the payment.
--   * What follows from a payment stops counting it: the cash flow, the payments
--     each side reads and the uniqueness of the SPEI reference (the same transfer
--     can be recorded again with the right amount, date or trip).
--   * The balances, the open items, the quick pay exposure and what can be
--     recorded read the ledger, so they follow without a change.
--
-- The statuses after a correction:
--   client   leaves `paid` for `invoiced` when Fulmis already invoiced it, else
--            `pending`; any other status stays. Past its date it reads `overdue`
--            at once (freight_effective_client_status) and the daily job tells.
--   carrier  `scheduled` while the client is paid up or its quick pay is approved,
--            else `pending` (read as `on_hold` past its date). Money that was
--            already sent stays: a side paid in full is still `paid` when it is
--            the client's payment that was wrong. A quick pay request or a
--            cancelled trip does not move.
--
-- Lock order: the exposure's advisory lock, then the ledger (as the approval of
-- a quick pay). Recording takes the ledger, then the lock of the reference.
--
-- Revert: drop reverse_freight_payment (nothing can be corrected then). Keep the
-- table and the reads: dropping them would count the corrected payments again.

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
-- 1. The corrections
-- ---------------------------------------------------------------------------
create table public.freight_payment_reversals (
  id uuid primary key default gen_random_uuid(),
  -- A payment is corrected once.
  payment_id uuid not null constraint freight_payment_reversals_payment_key unique
    references public.freight_payments (id) on delete cascade,
  reason text not null constraint freight_payment_reversals_reason_length
    check (reason = btrim(reason) and char_length(reason) between 3 and 500),
  reversed_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

comment on table public.freight_payment_reversals is
  'Payments of the freight recorded by mistake (O1): why, who corrected each one and when. A payment with a row here '
  'counts nowhere. Written only by reverse_freight_payment; the table is read by admins only, Logística reads '
  'logistics_finance_payments.';

create index freight_payment_reversals_reversed_by_idx on public.freight_payment_reversals (reversed_by);

create trigger freight_payment_reversals_audit_admin
after insert or update or delete on public.freight_payment_reversals
for each row execute function public.audit_admin_action();

revoke all on table public.freight_payment_reversals from anon, authenticated;
grant select on table public.freight_payment_reversals to authenticated;

alter table public.freight_payment_reversals enable row level security;

create policy freight_payment_reversals_select_admin
on public.freight_payment_reversals
for select
to authenticated
using ((select public.is_admin()));

-- ---------------------------------------------------------------------------
-- 2. One payment that counts per SPEI reference and direction
-- ---------------------------------------------------------------------------
-- It was a unique index. A corrected payment keeps its row, so the rule is now
-- "one that was not corrected", which an index cannot ask of another table. The
-- lock makes two sessions with the same reference take turns: the second one
-- sees the first (each statement of a volatile function has its own snapshot).
drop index public.freight_payments_reference_key;
create index freight_payments_reference_idx on public.freight_payments (direction, spei_reference);

create function public.freight_payments_one_per_reference()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name is distinct from 'freight_payments' or tg_when is distinct from 'BEFORE' then
    raise exception 'freight_payments_one_per_reference runs only before writing a payment' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended('public.freight_payments:' || new.direction::text || ':' || new.spei_reference, 0)
  );
  if exists (
    select 1 from public.freight_payments p
    where p.direction = new.direction and p.spei_reference = new.spei_reference and p.id <> new.id
      and not exists (select 1 from public.freight_payment_reversals r where r.payment_id = p.id)
  ) then
    raise exception 'this SPEI reference was already recorded' using errcode = '23505';
  end if;
  return new;
end;
$$;

revoke all on function public.freight_payments_one_per_reference() from public, anon, authenticated, service_role;

create trigger freight_payments_one_per_reference
before insert or update of direction, spei_reference on public.freight_payments
for each row execute function public.freight_payments_one_per_reference();

-- The retry of a recording finds the payment that counts, never a corrected one.
select pg_temp.patch_function(
  'public.freight_record_payment(uuid,public.freight_payment_direction,bigint,date,text,text)',
  $f$select * into v_existing from public.freight_payments
  where direction = p_direction and spei_reference = v_reference;$f$,
  $t$select p.* into v_existing from public.freight_payments p
  where p.direction = p_direction and p.spei_reference = v_reference
    and not exists (select 1 from public.freight_payment_reversals r where r.payment_id = p.id);$t$, 1);

-- ---------------------------------------------------------------------------
-- 3. The correction
-- ---------------------------------------------------------------------------
-- Raises 42501 for anyone but the principal of Logística (aal2) and the admin,
-- 22023 without a reason of 3 to 500 characters, P0002 for an unknown payment
-- and 55000 (detail `already_reversed`) for one already corrected. Returns the
-- id of the correction.
create function public.reverse_freight_payment(p_payment_id uuid, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment public.freight_payments;
  v_ledger public.freight_ledgers;
  v_trip public.trips;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_client boolean;
  v_client_paid bigint;
  v_carrier_paid bigint;
  v_client_status public.freight_client_status;
  v_carrier_status public.freight_carrier_status;
  v_quick_pay boolean;
  v_data jsonb;
  v_id uuid;
begin
  if not (public.is_admin() or public.is_logistics()) then
    raise exception 'only the principal of Logística or an admin corrects a payment' using errcode = '42501';
  end if;
  if char_length(v_reason) not between 3 and 500 then
    raise exception 'a reason of 3 to 500 characters is required' using errcode = '22023';
  end if;
  select * into v_payment from public.freight_payments where id = p_payment_id;
  if not found then
    raise exception 'payment not found' using errcode = 'P0002';
  end if;

  -- A client's payment taken out raises the quick pay exposure: an approval
  -- running now waits, so it adds it up with the limit.
  perform pg_advisory_xact_lock(hashtextextended('public.freight_quick_pay_exposure', 0));
  select * into v_ledger from public.freight_ledgers where id = v_payment.ledger_id for update;
  if exists (select 1 from public.freight_payment_reversals r where r.payment_id = v_payment.id) then
    raise exception 'this payment was already corrected' using errcode = '55000', detail = 'already_reversed';
  end if;

  insert into public.freight_payment_reversals (payment_id, reason, reversed_by)
  values (v_payment.id, v_reason, (select auth.uid()))
  returning id into v_id;

  v_client := v_payment.direction = 'client_to_fulmis';
  v_client_paid := v_ledger.client_paid_cents - case when v_client then v_payment.amount_cents else 0 end;
  v_carrier_paid := v_ledger.carrier_paid_cents - case when v_client then 0 else v_payment.amount_cents end;
  v_quick_pay := v_ledger.quick_pay_approved_at is not null;

  v_client_status := v_ledger.client_status;
  if v_client and v_client_status = 'paid' then
    v_client_status := case
      when v_ledger.client_terms_days is not null and exists (
        select 1 from public.freight_invoices i
        where i.trip_id = v_ledger.trip_id and i.direction = 'fulmis_to_client'
      ) then 'invoiced' else 'pending' end;
  end if;

  v_carrier_status := case
    when v_ledger.carrier_status in ('cancelled', 'quick_pay_requested') then v_ledger.carrier_status::text
    when v_ledger.carrier_status = 'paid' and v_client then 'paid'
    when v_client_status = 'paid' or v_quick_pay then 'scheduled'
    when v_ledger.carrier_status = 'on_hold' then 'on_hold'
    else 'pending'
  end;

  update public.freight_ledgers
  set client_paid_cents = v_client_paid,
      client_status = v_client_status,
      carrier_paid_cents = v_carrier_paid,
      carrier_status = v_carrier_status,
      -- A cancelled trip is reviewed because it has payments: without any, there is nothing to review.
      needs_review = needs_review and (v_client_paid > 0 or v_carrier_paid > 0)
  where id = v_ledger.id;

  -- Who was told of the payment (freight_record_payment), without the reason:
  -- it is internal and may name another company. The client is told of neither
  -- today (N-D6: client_notice_allowed).
  select * into v_trip from public.trips where id = v_ledger.trip_id;
  v_data := public.freight_notification_data(v_ledger.id, v_payment.amount_cents,
    jsonb_build_object('direction', v_payment.direction, 'paidOn', v_payment.paid_on));
  if v_client then
    perform public.notify_company(v_trip.shipper_company_id, 'shipper', 'freight_payment_reversed', v_data);
  else
    perform public.notify_carrier_staff(
      v_trip.carrier_company_id, v_trip.business_unit_id, 'freight_payment_reversed', v_data);
  end if;

  return v_id;
end;
$$;

revoke all on function public.reverse_freight_payment(uuid, text) from public, anon;
grant execute on function public.reverse_freight_payment(uuid, text) to authenticated;

-- The notice carries an amount: on the carrier's side only the Gerente reads
-- it (D53); on the client's, who has payments.view.
select pg_temp.patch_function('public.is_collection_notification(public.notification_type)',
  $f$'freight_payment_received', $f$, $t$'freight_payment_received', 'freight_payment_reversed', $t$, 1);
select pg_temp.patch_function('public.client_notice_perm(public.notification_type,jsonb)',
  $f$when 'freight_overdue' then 'payments.view'$f$,
  $t$when 'freight_payment_reversed' then 'payments.view'
    when 'freight_overdue' then 'payments.view'$t$, 1);

-- ---------------------------------------------------------------------------
-- 4. The reads
-- ---------------------------------------------------------------------------
-- Each side reads the payments that count, the ones its balance adds up.
select pg_temp.patch_function('public.shipper_freight_ledger()',
  $f$where p.ledger_id = f.id and p.direction = 'client_to_fulmis'$f$,
  $t$where p.ledger_id = f.id and p.direction = 'client_to_fulmis'
             and not exists (select 1 from public.freight_payment_reversals r where r.payment_id = p.id)$t$, 1);
select pg_temp.patch_function('public.carrier_freight_ledger()',
  $f$where p.ledger_id = f.id and p.direction = 'fulmis_to_carrier'$f$,
  $t$where p.ledger_id = f.id and p.direction = 'fulmis_to_carrier'
             and not exists (select 1 from public.freight_payment_reversals r where r.payment_id = p.id)$t$, 1);

-- The money of a corrected payment never moved: it leaves the month it was in.
select pg_temp.patch_function('public.logistics_finance_cashflow(date,date)',
  $f$from public.freight_payments p
    group by 1$f$,
  $t$from public.freight_payments p
    where not exists (select 1 from public.freight_payment_reversals r where r.payment_id = p.id)
    group by 1$t$, 1);

-- The admin and Logística read them all, with the correction.
select pg_temp.patch_function('public.admin_freight_ledger()',
  $f$'speiReference', p.spei_reference, 'note', p.note
           ) order by p.paid_on, p.created_at)
           from public.freight_payments p$f$,
  $t$'speiReference', p.spei_reference, 'note', p.note,
             'reversedAt', r.created_at, 'reversalReason', r.reason, 'reversedBy', rp.full_name
           ) order by p.paid_on, p.created_at)
           from public.freight_payments p
           left join public.freight_payment_reversals r on r.payment_id = p.id
           left join public.profiles rp on rp.id = r.reversed_by$t$, 1);

-- As in 20270110000000_logistics_finance_access.sql, plus the correction.
drop function public.logistics_finance_payments(integer, integer);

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
  reversed_at timestamptz,
  reversed_by_name text,
  reversal_reason text,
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
         p.spei_reference, p.note, r.full_name, p.created_at,
         x.created_at, xr.full_name, x.reason, count(*) over ()
  from public.freight_payments p
  join public.freight_ledgers f on f.id = p.ledger_id
  join public.trips t on t.id = f.trip_id
  join public.loads l on l.id = t.load_id
  join public.companies c
    on c.id = case p.direction when 'client_to_fulmis' then t.shipper_company_id else t.carrier_company_id end
  left join public.profiles r on r.id = p.recorded_by
  left join public.freight_payment_reversals x on x.payment_id = p.id
  left join public.profiles xr on xr.id = x.reversed_by
  order by p.created_at desc, p.id
  limit least(greatest(coalesce(p_limit, 50), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

revoke all on function public.logistics_finance_payments(integer, integer) from public, anon;
grant execute on function public.logistics_finance_payments(integer, integer) to authenticated;
