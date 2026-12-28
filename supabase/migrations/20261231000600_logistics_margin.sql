-- L5 · Margen mínimo y aprobaciones (L-D1, docs/plan-logistica.md).
--
--   * A minimum margin (the client's price minus the carrier's amount, in
--     cents): one global value (logistics_margin_policy, 0 until the principal
--     sets it, so nothing changes by itself) and one per employee
--     (logistics_staff.min_margin_cents, L1), which wins when it is set.
--   * An employee with offers.respond answers the offers of a brokered load
--     (accept, reject, counter). Accepting through logistics_accept_offer: if
--     the margin stays at or over their minimum the offer is contracted as
--     always; below it, a request is created for the principal
--     (logistics_margin_approvals), the offer stays pending (not contracted)
--     and the principal is told. An employee never approves their own request:
--     only the principal decides (logistics_decide_margin_approval).
--   * accept_offer refuses an employee (it has no minimum), and a counteroffer
--     of an employee under their minimum is refused (the carrier would accept
--     it and the load would be contracted without approval).
--   * The principal and the admin keep answering as before: the minimum binds
--     the employees, the principal being who approves.
--   * The minimum and the requests are the principal's: no client, carrier or
--     employee reads them (matrix §1.2). The employee sees only whether their
--     request waits or was answered, without any figure.
--   * To revert: drop these functions, the trigger and the two tables, and
--     restore lock_offer_for_response, accept_offer and counter_offer from
--     20261211000200 / 20261017000000 / 20261110090100.

-- ---------------------------------------------------------------------------
-- The global minimum margin (one row)
-- ---------------------------------------------------------------------------
create table public.logistics_margin_policy (
  singleton boolean primary key default true constraint logistics_margin_policy_singleton check (singleton),
  min_margin_cents bigint not null default 0
    constraint logistics_margin_policy_range check (min_margin_cents >= 0 and min_margin_cents <= 10000000000),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

comment on table public.logistics_margin_policy is
  'The global minimum margin of Logística, in cents (L5). Read by the principal and the admin; written only by set_logistics_min_margin.';

insert into public.logistics_margin_policy (singleton) values (true);

revoke all on table public.logistics_margin_policy from public, anon, authenticated;
grant select on table public.logistics_margin_policy to authenticated;
alter table public.logistics_margin_policy enable row level security;

create policy logistics_margin_policy_select
on public.logistics_margin_policy
for select
to authenticated
using ((select public.is_admin()) or (select public.is_logistics()));

-- ---------------------------------------------------------------------------
-- The requests of approval
-- ---------------------------------------------------------------------------
create table public.logistics_margin_approvals (
  id uuid primary key default gen_random_uuid(),
  offer_id uuid not null references public.offers (id) on delete cascade,
  load_id uuid not null references public.loads (id) on delete cascade,
  requested_by uuid not null references auth.users (id) on delete cascade,
  -- What was true when the employee asked, so the answer does not move.
  amount_cents bigint not null constraint logistics_margin_approvals_amount check (amount_cents > 0),
  client_price_cents bigint not null constraint logistics_margin_approvals_price check (client_price_cents > 0),
  margin_cents bigint not null constraint logistics_margin_approvals_margin check (margin_cents >= 0),
  min_margin_cents bigint not null constraint logistics_margin_approvals_min check (min_margin_cents > margin_cents),
  -- pending: waits for the principal; approved: contracted; rejected: the
  -- principal said no; void: the offer left (answered, withdrawn, load closed).
  status text not null default 'pending'
    constraint logistics_margin_approvals_status check (status in ('pending', 'approved', 'rejected', 'void')),
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  decision_note text constraint logistics_margin_approvals_note check (char_length(decision_note) <= 1000),
  created_at timestamptz not null default now(),
  constraint logistics_margin_approvals_decided check ((status = 'pending') = (decided_at is null))
);

comment on table public.logistics_margin_approvals is
  'Requests of the principal to contract an offer under the minimum margin (L5). Written only by the RPCs of Logística; '
  'read by the principal and the admin (the margin is the platform''s, I6).';

-- One open request per offer: two acceptances of the same offer share it.
create unique index logistics_margin_approvals_one_pending_idx
  on public.logistics_margin_approvals (offer_id) where status = 'pending';
create index logistics_margin_approvals_load_idx on public.logistics_margin_approvals (load_id);
create index logistics_margin_approvals_offer_idx on public.logistics_margin_approvals (offer_id);
create index logistics_margin_approvals_requested_by_idx on public.logistics_margin_approvals (requested_by);

revoke all on table public.logistics_margin_approvals from public, anon, authenticated;
grant select on table public.logistics_margin_approvals to authenticated;
alter table public.logistics_margin_approvals enable row level security;

create policy logistics_margin_approvals_select
on public.logistics_margin_approvals
for select
to authenticated
using ((select public.is_admin()) or (select public.is_logistics()));

-- Who did what, in audit_log (it records the admin, the principal and the staff).
create trigger logistics_margin_approvals_audit
after insert or update on public.logistics_margin_approvals
for each row execute function public.audit_admin_action();

-- An offer that stops being pending (answered, withdrawn, load cancelled or
-- contracted with another) closes its request. The approval that contracts the
-- offer is already `approved` when the offer changes, so it is not touched.
create function public.void_margin_approvals_of_offer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.logistics_margin_approvals a
  set status = 'void', decided_at = now()
  where a.offer_id = new.id and a.status = 'pending';
  return null;
end;
$$;

revoke all on function public.void_margin_approvals_of_offer() from public, anon, authenticated;

create trigger offers_void_margin_approvals
after update of status on public.offers
for each row
when (old.status = 'pending' and new.status <> 'pending')
execute function public.void_margin_approvals_of_offer();

-- ---------------------------------------------------------------------------
-- The minimum that binds a person: their own, or else the global one.
-- ---------------------------------------------------------------------------
create function public.logistics_min_margin_for(p_user_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select s.min_margin_cents from public.logistics_staff s where s.user_id = p_user_id),
    (select g.min_margin_cents from public.logistics_margin_policy g where g.singleton),
    0
  );
$$;

revoke all on function public.logistics_min_margin_for(uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- RPCs: the global minimum. Only the principal.
-- ---------------------------------------------------------------------------
create function public.logistics_min_margin()
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_logistics() then
    raise exception 'only the principal of Logística reads the minimum margin' using errcode = '42501';
  end if;
  return (select g.min_margin_cents from public.logistics_margin_policy g where g.singleton);
end;
$$;

revoke all on function public.logistics_min_margin() from public, anon;
grant execute on function public.logistics_min_margin() to authenticated;

create function public.set_logistics_min_margin(p_min_margin_cents bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_old bigint;
begin
  if v_uid is null or not public.is_logistics() then
    raise exception 'only the principal of Logística sets the minimum margin' using errcode = '42501';
  end if;
  if p_min_margin_cents is null or p_min_margin_cents < 0 or p_min_margin_cents > 10000000000 then
    raise exception 'the minimum margin is out of range' using errcode = '22023';
  end if;

  select g.min_margin_cents into v_old from public.logistics_margin_policy g where g.singleton for update;
  -- The same value is not a change: nothing to write or to audit.
  if v_old = p_min_margin_cents then
    return;
  end if;
  update public.logistics_margin_policy
  set min_margin_cents = p_min_margin_cents, updated_by = v_uid, updated_at = now()
  where singleton;

  insert into public.audit_log (actor_id, action, table_name, record_id, old_data, new_data)
  values (v_uid, 'update', 'logistics_margin_policy', null,
          jsonb_build_object('min_margin_cents', v_old),
          jsonb_build_object('min_margin_cents', p_min_margin_cents));
end;
$$;

revoke all on function public.set_logistics_min_margin(bigint) from public, anon;
grant execute on function public.set_logistics_min_margin(bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- Answering offers: an employee with offers.respond answers as Transport.
-- Same as W2 (20261211000200_logistics.sql), except for that.
-- ---------------------------------------------------------------------------
create or replace function public.lock_offer_for_response(p_offer_id uuid, p_by text)
returns public.offers
language plpgsql
set search_path = ''
as $$
declare
  v_offer public.offers;
  v_caller_side public.offer_side;
  v_load_status public.load_status;
  v_brokered boolean;
begin
  -- The parties and the load of an offer never change (nor whether the load
  -- is brokered), so the caller is authorized before any lock is taken:
  -- strangers cannot lock other loads.
  select * into v_offer from public.offers where id = p_offer_id;
  v_brokered := found and public.load_brokered(v_offer.load_id);
  if found and v_brokered and (
    public.is_admin() or public.is_logistics() or public.has_logistics_permission('offers.respond')
  ) then
    v_caller_side := 'shipper';
  elsif found and not v_brokered and v_offer.shipper_company_id = public.auth_shipper_company_id() then
    v_caller_side := 'shipper';
  elsif found and v_offer.carrier_company_id = public.auth_carrier_company_id() and public.can_operate_unit(
    (select n.business_unit_id from public.negotiations n where n.id = v_offer.negotiation_id)
  ) then
    v_caller_side := 'carrier';
  else
    raise exception 'offer not found' using errcode = '42501';
  end if;

  select l.status into v_load_status from public.loads l where l.id = v_offer.load_id for update;
  select * into v_offer from public.offers where id = p_offer_id for update;

  if (p_by = 'author') <> (v_caller_side = v_offer.side) then
    raise exception 'offer cannot be answered by this side' using errcode = '42501';
  end if;
  if v_offer.status <> 'pending' then
    raise exception 'offer is no longer pending (status %)', v_offer.status using errcode = '55000';
  end if;
  if v_load_status not in ('published', 'negotiating') then
    raise exception 'load is no longer open (status %)', v_load_status using errcode = '55000';
  end if;
  if p_by = 'counterparty' and not public.lock_company_approved(
    case v_caller_side when 'shipper' then v_offer.shipper_company_id else v_offer.carrier_company_id end
  ) then
    raise exception 'company is not approved' using errcode = '42501';
  end if;

  return v_offer;
end;
$$;

revoke all on function public.lock_offer_for_response(uuid, text) from public, anon, authenticated;

-- Same as W2 (20261211000200_logistics.sql), except an employee with
-- offers.respond opens the conversations of the trip of a brokered load too
-- (their acceptance creates it); they still read none of them.
create or replace function public.open_conversation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Caller check: only as the after insert trigger of a negotiation or a trip
  -- (Postgres also refuses a direct call, and EXECUTE is revoked).
  if tg_op is distinct from 'INSERT' or tg_when is distinct from 'AFTER'
     or tg_table_name not in ('negotiations', 'trips') then
    raise exception 'open_conversation runs only after inserting a negotiation or a trip'
      using errcode = '42501';
  end if;
  -- And a signed-in caller is one of its parties (or an admin): the RPCs that
  -- create negotiations and trips run as the carrier or the shipper. The
  -- migrations, the seed and the service role run without a user.
  if auth.uid() is not null
     and not public.is_admin()
     and not (
       (public.is_logistics() or public.has_logistics_permission('offers.respond'))
       and public.load_brokered(new.load_id)
     )
     and public.auth_company_id() is distinct from new.shipper_company_id
     and public.auth_company_id() is distinct from new.carrier_company_id then
    raise exception 'only a party opens its conversations' using errcode = '42501';
  end if;
  if tg_table_name = 'negotiations' then
    insert into public.conversations (kind, negotiation_id, load_id, shipper_company_id, carrier_company_id)
    values ('negotiation', new.id, new.load_id, new.shipper_company_id, new.carrier_company_id);
  else
    insert into public.conversations (kind, trip_id, load_id, shipper_company_id, carrier_company_id)
    values
      ('trip', new.id, new.load_id, new.shipper_company_id, new.carrier_company_id),
      ('trip_internal', new.id, new.load_id, new.shipper_company_id, new.carrier_company_id);
  end if;
  return null;
end;
$$;

revoke all on function public.open_conversation() from public, anon, authenticated;

-- Same as B16 (20261017000000_admin_operations.sql), except an employee of
-- Logística does not accept through it: they have a minimum margin, which
-- logistics_accept_offer applies.
create or replace function public.accept_offer(p_offer_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.has_logistics_permission('offers.respond') then
    raise exception 'an employee of Logística accepts through logistics_accept_offer' using errcode = '42501';
  end if;
  return public.apply_offer_acceptance(public.lock_offer_for_response(p_offer_id, 'counterparty'));
end;
$$;

revoke all on function public.accept_offer(uuid) from public, anon;
grant execute on function public.accept_offer(uuid) to authenticated;

-- Same as I6 (20261110090100_brokered_loads.sql), except an employee of
-- Logística cannot counter under their minimum margin (the carrier would
-- accept it and the load would be contracted without the principal's approval).
create or replace function public.counter_offer(p_offer_id uuid, p_amount_cents bigint, p_conditions text default null, p_vehicle_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_offer public.offers := public.lock_offer_for_response(p_offer_id, 'counterparty');
  v_side public.offer_side := case v_offer.side when 'carrier' then 'shipper' else 'carrier' end::public.offer_side;
  v_conditions text := nullif(btrim(p_conditions), '');
  v_new_id uuid;
begin
  perform public.assert_pickup_open(v_offer.load_id);
  perform public.check_offer_fields(v_offer.carrier_company_id, v_side, p_amount_cents, v_conditions, p_vehicle_id);
  perform public.assert_vehicle_in_unit(
    p_vehicle_id, (select n.business_unit_id from public.negotiations n where n.id = v_offer.negotiation_id)
  );
  if v_side = 'shipper' and public.load_brokered(v_offer.load_id) then
    perform public.assert_brokered_margin(v_offer.load_id, p_amount_cents);
    if public.has_logistics_permission('offers.respond') and (
      (select p.client_price_cents from public.load_client_prices p where p.load_id = v_offer.load_id and p.status = 'approved')
        - p_amount_cents < public.logistics_min_margin_for(v_uid)
    ) then
      raise exception 'the counteroffer leaves the margin under the minimum' using errcode = '55000', detail = 'margin_below_minimum';
    end if;
  end if;

  update public.offers
  set status = 'countered', responded_by = v_uid, responded_at = now()
  where id = v_offer.id;

  insert into public.offers (
    negotiation_id, load_id, shipper_company_id, carrier_company_id, side, amount_cents, conditions, vehicle_id,
    parent_offer_id, created_by
  ) values (
    v_offer.negotiation_id, v_offer.load_id, v_offer.shipper_company_id, v_offer.carrier_company_id, v_side,
    p_amount_cents, v_conditions, p_vehicle_id, v_offer.id, v_uid
  )
  returning id into v_new_id;

  update public.negotiations set updated_at = now() where id = v_offer.negotiation_id;
  return v_new_id;
end;
$$;

revoke all on function public.counter_offer(uuid, bigint, text, uuid) from public, anon;
grant execute on function public.counter_offer(uuid, bigint, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: an employee accepts an offer. At or over their minimum margin the offer
-- is contracted ('accepted', with the trip); under it, a request goes to the
-- principal and the offer waits, not contracted ('waiting'). The same offer
-- asked twice shares its request. An offer the principal already turned down
-- (rejected request) cannot be asked again: counter or reject it.
-- ---------------------------------------------------------------------------
create function public.logistics_accept_offer(p_offer_id uuid)
returns table (outcome text, trip uuid, approval uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_offer public.offers;
  v_price bigint;
  v_min bigint;
  v_margin bigint;
  v_approval uuid;
  v_name text;
begin
  if v_uid is null or not public.has_logistics_permission('offers.respond') then
    raise exception 'not allowed to answer offers' using errcode = '42501';
  end if;

  v_offer := public.lock_offer_for_response(p_offer_id, 'counterparty');
  perform public.assert_brokered_margin(v_offer.load_id, v_offer.amount_cents);
  select p.client_price_cents into v_price
  from public.load_client_prices p where p.load_id = v_offer.load_id and p.status = 'approved';
  v_min := public.logistics_min_margin_for(v_uid);
  v_margin := v_price - v_offer.amount_cents;

  if v_margin >= v_min then
    return query select 'accepted'::text, public.apply_offer_acceptance(v_offer), null::uuid;
    return;
  end if;

  if exists (
    select 1 from public.logistics_margin_approvals a where a.offer_id = v_offer.id and a.status = 'rejected'
  ) then
    raise exception 'the principal did not approve this margin' using errcode = '55000', detail = 'margin_approval_rejected';
  end if;

  select a.id into v_approval
  from public.logistics_margin_approvals a where a.offer_id = v_offer.id and a.status = 'pending';
  if v_approval is null then
    insert into public.logistics_margin_approvals (
      offer_id, load_id, requested_by, amount_cents, client_price_cents, margin_cents, min_margin_cents
    ) values (v_offer.id, v_offer.load_id, v_uid, v_offer.amount_cents, v_price, v_margin, v_min)
    returning id into v_approval;

    select pr.full_name into v_name from public.profiles pr where pr.id = v_uid;
    insert into public.notifications (user_id, type, data)
    select p.id, 'margin_approval_requested',
           jsonb_build_object('offerId', v_offer.id, 'approvalId', v_approval, 'amountCents', v_offer.amount_cents,
                              'requesterName', v_name)
             || public.load_route_data(v_offer.load_id)
    from public.profiles p where p.role = 'logistics';
  end if;
  return query select 'waiting'::text, null::uuid, v_approval;
end;
$$;

revoke all on function public.logistics_accept_offer(uuid) from public, anon;
grant execute on function public.logistics_accept_offer(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: the principal answers a request. Approving contracts the offer (the
-- trip is created as with any acceptance); declining leaves the offer pending.
-- Only the principal: an employee cannot approve (not even their own).
-- ---------------------------------------------------------------------------
create function public.logistics_decide_margin_approval(
  p_approval_id uuid,
  p_approve boolean,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_note text := nullif(btrim(p_note), '');
  v_offer_id uuid;
  v_offer public.offers;
  v_approval public.logistics_margin_approvals;
  v_trip uuid;
begin
  if v_uid is null or not public.is_logistics() then
    raise exception 'only the principal of Logística answers a margin request' using errcode = '42501';
  end if;
  if p_approve is null then
    raise exception 'p_approve is required' using errcode = '22023';
  end if;
  if char_length(v_note) > 1000 then
    raise exception 'note is too long' using errcode = '22023';
  end if;

  select a.offer_id into v_offer_id from public.logistics_margin_approvals a where a.id = p_approval_id;
  if not found then
    raise exception 'request not found' using errcode = 'P0002';
  end if;
  -- The load and the offer first (the same order as every answer), then the request.
  v_offer := public.lock_offer_for_response(v_offer_id, 'counterparty');
  select * into v_approval from public.logistics_margin_approvals a where a.id = p_approval_id for update;
  if v_approval.status <> 'pending' then
    raise exception 'request already answered' using errcode = '55000';
  end if;

  update public.logistics_margin_approvals
  set status = case when p_approve then 'approved' else 'rejected' end,
      decided_by = v_uid, decided_at = now(), decision_note = v_note
  where id = v_approval.id;

  if p_approve then
    v_trip := public.apply_offer_acceptance(v_offer);
  end if;

  insert into public.notifications (user_id, type, data)
  select v_approval.requested_by, 'margin_approval_decided',
         jsonb_build_object('offerId', v_offer.id, 'approved', p_approve)
           || case when v_note is null then '{}'::jsonb else jsonb_build_object('note', v_note) end
           || public.load_route_data(v_offer.load_id)
  where exists (select 1 from public.logistics_staff s where s.user_id = v_approval.requested_by and s.active);
  return v_trip;
end;
$$;

revoke all on function public.logistics_decide_margin_approval(uuid, boolean, text) from public, anon;
grant execute on function public.logistics_decide_margin_approval(uuid, boolean, text) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: the inbox of the principal: the requests waiting (oldest first) and the
-- last answered ones, with the figures (the margin is the principal's).
-- ---------------------------------------------------------------------------
create function public.logistics_margin_approvals_inbox(p_limit integer default 50)
returns table (
  approval_id uuid,
  offer_id uuid,
  load_id uuid,
  status text,
  origin_city text,
  destination_city text,
  shipper_name text,
  carrier_name text,
  amount_cents bigint,
  client_price_cents bigint,
  margin_cents bigint,
  min_margin_cents bigint,
  requested_by uuid,
  requester_name text,
  created_at timestamptz,
  decided_at timestamptz,
  decision_note text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not public.is_logistics() then
    raise exception 'only the principal of Logística reads the margin requests' using errcode = '42501';
  end if;
  return query
  select a.id, a.offer_id, a.load_id, a.status, l.origin_city, l.destination_city,
         sc.legal_name, cc.legal_name, a.amount_cents, a.client_price_cents, a.margin_cents, a.min_margin_cents,
         a.requested_by, pr.full_name, a.created_at, a.decided_at, a.decision_note
  from public.logistics_margin_approvals a
  join public.loads l on l.id = a.load_id
  join public.companies sc on sc.id = l.shipper_company_id
  join public.offers o on o.id = a.offer_id
  join public.companies cc on cc.id = o.carrier_company_id
  left join public.profiles pr on pr.id = a.requested_by
  where a.status <> 'void'
  order by (a.status <> 'pending'),
           case when a.status = 'pending' then a.created_at end asc,
           a.decided_at desc nulls last,
           a.id
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
end;
$$;

revoke all on function public.logistics_margin_approvals_inbox(integer) from public, anon;
grant execute on function public.logistics_margin_approvals_inbox(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: the requests of one load, for its screen. The principal and an employee
-- with loads.view; the figures and who asked only for the principal (an employee sees that
-- a request waits or was answered, and the note, never the margin nor a coworker's name).
-- ---------------------------------------------------------------------------
create function public.logistics_load_margin_approvals(p_load_id uuid)
returns table (
  approval_id uuid,
  offer_id uuid,
  status text,
  requested_by uuid,
  requester_name text,
  created_at timestamptz,
  decided_at timestamptz,
  decision_note text,
  margin_cents bigint,
  min_margin_cents bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_principal boolean := public.is_logistics();
begin
  if (select auth.uid()) is null or not (v_principal or public.has_logistics_permission('loads.view')) then
    raise exception 'not allowed to read the loads' using errcode = '42501';
  end if;
  return query
  select a.id, a.offer_id, a.status,
         case when v_principal or a.requested_by = (select auth.uid()) then a.requested_by end,
         case when v_principal or a.requested_by = (select auth.uid()) then pr.full_name end,
         a.created_at, a.decided_at, a.decision_note,
         case when v_principal then a.margin_cents end,
         case when v_principal then a.min_margin_cents end
  from public.logistics_margin_approvals a
  left join public.profiles pr on pr.id = a.requested_by
  where a.load_id = p_load_id and a.status <> 'void'
  order by a.created_at desc, a.id;
end;
$$;

revoke all on function public.logistics_load_margin_approvals(uuid) from public, anon;
grant execute on function public.logistics_load_margin_approvals(uuid) to authenticated;
