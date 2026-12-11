-- W2 · Logística: every load of a client goes through JP (docs/plan-ola-w.md
-- §W2, D39-E1).
--
--   * Role `logistics`: staff of the platform, as the admin. No company, the
--     second factor (aal2) for everything it can do, and only what is
--     brokered. An admin gives it and takes it with admin_set_logistics
--     (audited); taking it gives the account its previous role back.
--   * Of everything that asks for is_admin(), logistics enters only here, and
--     only for brokered loads:
--       - admin_quote_brokered_load, admin_brokered_loads (both prices);
--       - lock_offer_for_response (accept, reject, counter and withdraw as
--         Transport) and, behind it, open_conversation (the trip that an
--         acceptance creates opens its chats);
--       - load_negotiation_carriers and load_offer_vehicles (who offers and
--         with which unit);
--       - load_is_brokered, and the select policies of load_client_prices,
--         loads, negotiations, offers and trips (a policy of its own on each).
--     Everything else keeps asking for an admin: documents, companies, users,
--     settings, the audit log, the freight ledger, direct loads, chats, the
--     events, files and position of a trip, cancel_load and cancel_trip,
--     admin_create_offer and admin_accept_offer.
--   * loads.direct_publishing (platform setting, off): publish_load is closed
--     to the clients, with the stable detail `direct_publishing_closed`. The
--     loads already published follow their course.
--   * request_brokered_draft: a draft the client already has is sent to the
--     platform, with the checks of request_brokered_load.
--   * Notices: what the admins get about a brokered load goes to logistics
--     too, plus a new one when the client accepts the price. The staff reads
--     its notices only with the second factor.

-- ---------------------------------------------------------------------------
-- The role
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column role_before_logistics public.user_role,
  add constraint profiles_logistics_without_company check (role <> 'logistics' or company_id is null),
  add constraint profiles_logistics_previous_role check ((role = 'logistics') = (role_before_logistics is not null)),
  add constraint profiles_role_before_logistics_allowed check (role_before_logistics in ('shipper', 'manager', 'coordinator'));

comment on column public.profiles.role_before_logistics is
  'The role an account had before admin_set_logistics gave it `logistics` (D39-E1); null for any other account. Written only by that RPC.';

-- Whether the caller is logistics with the second factor confirmed (D46), as
-- is_admin(). It never includes the admin: a check that takes both says so.
create function public.is_logistics()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select auth.jwt()) ->> 'aal', '') = 'aal2'
     and exists (
       select 1 from public.profiles p
       where p.id = (select auth.uid()) and p.role = 'logistics'
     );
$$;

revoke all on function public.is_logistics() from public, anon;
grant execute on function public.is_logistics() to authenticated;

-- Gives (p_on) or takes the role. Only to an account without a company or an
-- operator's record: a Gerente (as JP in his own carrier) needs another
-- account, so nobody negotiates with their own company in the name of
-- Transport. Repeating it changes nothing.
create function public.admin_set_logistics(p_user_id uuid, p_on boolean)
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
    -- notices with the clients' prices and the carriers' offers.
    delete from public.notifications n
    where n.user_id = v_profile.id
      and (n.type in ('brokered_load_requested', 'brokered_quote_approved') or n.data ->> 'brokered' = 'true');
  end if;

  insert into public.audit_log (actor_id, action, table_name, record_id, old_data, new_data)
  values ((select auth.uid()), 'update', 'profiles', v_profile.id,
          jsonb_build_object('id', v_profile.id, 'role', v_profile.role),
          jsonb_build_object('id', v_profile.id, 'role', v_role));
end;
$$;

revoke all on function public.admin_set_logistics(uuid, boolean) from public, anon;
grant execute on function public.admin_set_logistics(uuid, boolean) to authenticated;

-- Same as B16 (20261017000000_admin_operations.sql), except that what
-- logistics changes is audited too.
create or replace function public.audit_admin_action()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
begin
  if not (public.is_admin() or public.is_logistics()) then
    return null;
  end if;

  insert into public.audit_log (actor_id, action, table_name, record_id, company_id, old_data, new_data)
  values (
    (select auth.uid()),
    lower(tg_op),
    tg_table_name,
    (v_row ->> 'id')::uuid,
    case tg_table_name
      when 'companies' then (v_row ->> 'id')::uuid
      when 'loads' then (v_row ->> 'shipper_company_id')::uuid
      when 'offers' then (v_row ->> 'shipper_company_id')::uuid
      when 'negotiations' then (v_row ->> 'shipper_company_id')::uuid
      when 'trips' then (v_row ->> 'carrier_company_id')::uuid
      when 'incidents' then (select t.carrier_company_id from public.trips t where t.id = (v_row ->> 'trip_id')::uuid)
      else (v_row ->> 'company_id')::uuid
    end,
    v_old,
    v_new
  );
  return null;
end;
$$;

revoke all on function public.audit_admin_action() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Reads: only what is brokered
-- ---------------------------------------------------------------------------
-- Same as I6 (20261110090100_brokered_loads.sql), except it also answers
-- logistics.
create or replace function public.load_is_brokered(p_load_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.loads l
    where l.id = p_load_id
      and l.brokered
      and (
        l.shipper_company_id = public.auth_shipper_company_id()
        or public.is_admin()
        or public.is_logistics()
        or exists (
          select 1 from public.negotiations n
          where n.load_id = l.id and n.carrier_company_id = public.auth_carrier_company_id()
        )
      )
  );
$$;

revoke all on function public.load_is_brokered(uuid) from public, anon;
grant execute on function public.load_is_brokered(uuid) to authenticated;

create policy load_client_prices_select_logistics
on public.load_client_prices
for select
to authenticated
using ((select public.is_logistics()));

create policy loads_select_logistics
on public.loads
for select
to authenticated
using (brokered and (select public.is_logistics()));

create policy negotiations_select_logistics
on public.negotiations
for select
to authenticated
using ((select public.is_logistics()) and public.load_is_brokered(load_id));

create policy offers_select_logistics
on public.offers
for select
to authenticated
using ((select public.is_logistics()) and public.load_is_brokered(load_id));

create policy trips_select_logistics
on public.trips
for select
to authenticated
using ((select public.is_logistics()) and public.load_is_brokered(load_id));

-- The policies of these tables open to whoever reads the trip's row, so the
-- one above would open them too. Logistics follows the status of the trip, not
-- its events (with their position), photos, incidents or files. The trip's
-- documents are already closed by trip_document_readable.
alter policy trip_events_select on public.trip_events
using (exists (select 1 from public.trips t where t.id = trip_events.trip_id) and not (select public.is_logistics()));

alter policy trip_evidence_select on public.trip_evidence
using (exists (select 1 from public.trips t where t.id = trip_evidence.trip_id) and not (select public.is_logistics()));

alter policy incidents_select on public.incidents
using (exists (select 1 from public.trips t where t.id = incidents.trip_id) and not (select public.is_logistics()));

alter policy evidence_bucket_select_trip_parties on storage.objects
using (
  bucket_id = 'evidence'
  and exists (select 1 from public.trips t where t.id::text = split_part(objects.name, '/', 1))
  and not (select public.is_logistics())
);

-- Same as I6, except logistics reads the carriers of a brokered load.
create or replace function public.load_negotiation_carriers(p_load_id uuid)
returns table (
  negotiation_id uuid,
  conversation_id uuid,
  carrier_company_id uuid,
  carrier_legal_name text,
  carrier_status public.verification_status,
  unread_messages bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select n.id, cv.id, c.id, c.legal_name, c.status,
         (
           select count(*)
           from public.messages m
           where m.conversation_id = cv.id
             and m.sender_id is distinct from (select auth.uid())
             and m.created_at > coalesce(
               (select r.last_read_at from public.message_reads r
                where r.conversation_id = cv.id and r.user_id = (select auth.uid())),
               '-infinity'::timestamptz
             )
         )
  from public.negotiations n
  join public.companies c on c.id = n.carrier_company_id
  left join public.conversations cv on cv.negotiation_id = n.id
  where n.load_id = p_load_id
    and (
      (n.shipper_company_id = (select public.auth_shipper_company_id()) and not public.load_brokered(n.load_id))
      or (select public.is_admin())
      or ((select public.is_logistics()) and public.load_brokered(n.load_id))
    )
  order by n.created_at, n.id;
$$;

revoke all on function public.load_negotiation_carriers(uuid) from public, anon;
grant execute on function public.load_negotiation_carriers(uuid) to authenticated;

-- Same as I6, except logistics reads the units offered on a brokered load.
create or replace function public.load_offer_vehicles(p_load_id uuid)
returns table (
  vehicle_id uuid,
  kind public.vehicle_kind,
  unit_type public.unit_type,
  capacity_kg integer,
  capacity_m3 numeric,
  features public.special_requirement[],
  model_year integer,
  documents_complete boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select v.id, v.kind, v.unit_type, v.capacity_kg, v.capacity_m3, v.features, v.model_year,
         not exists (select 1 from public.vehicle_missing_requirements(v.id))
  from public.vehicles v
  where v.id in (
    select o.vehicle_id
    from public.offers o
    where o.load_id = p_load_id
      and o.vehicle_id is not null
      and (
        (o.shipper_company_id = (select public.auth_shipper_company_id()) and not public.load_brokered(o.load_id))
        or (select public.is_admin())
        or ((select public.is_logistics()) and public.load_brokered(o.load_id))
      )
  )
  order by v.id;
$$;

revoke all on function public.load_offer_vehicles(uuid) from public, anon;
grant execute on function public.load_offer_vehicles(uuid) to authenticated;

-- Same as I6, except logistics lists them too.
create or replace function public.admin_brokered_loads()
returns table (
  load_id uuid,
  load_status public.load_status,
  quote_status public.brokered_quote_status,
  shipper_company_id uuid,
  shipper_name text,
  origin_city text,
  destination_city text,
  pickup_window_start timestamptz,
  pickup_window_end timestamptz,
  target_price_cents bigint,
  client_price_cents bigint,
  carrier_price_cents bigint,
  agreed_price_cents bigint,
  pending_offers bigint,
  requested_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (public.is_admin() or public.is_logistics()) then
    raise exception 'only admins and logistics read the brokered loads' using errcode = '42501';
  end if;
  return query
  select l.id, l.status, p.status, l.shipper_company_id, c.legal_name, l.origin_city, l.destination_city,
         l.pickup_window_start, l.pickup_window_end,
         p.target_price_cents, p.client_price_cents, nullif(l.proposed_price_cents, 0), l.agreed_price_cents,
         (select count(*) from public.offers o where o.load_id = l.id and o.status = 'pending' and o.side = 'carrier'),
         p.created_at
  from public.loads l
  join public.load_client_prices p on p.load_id = l.id
  join public.companies c on c.id = l.shipper_company_id
  where l.brokered and l.archived_at is null
  order by (p.status = 'requested') desc, l.pickup_window_start, l.id;
end;
$$;

revoke all on function public.admin_brokered_loads() from public, anon;
grant execute on function public.admin_brokered_loads() to authenticated;

-- ---------------------------------------------------------------------------
-- Notices: the admins and logistics
-- ---------------------------------------------------------------------------
-- What is told about a brokered load, except to who did it. Same shape as
-- notify_admins.
create function public.notify_brokered_staff(p_type public.notification_type, p_data jsonb)
returns void
language sql
set search_path = ''
as $$
  insert into public.notifications (user_id, type, data)
  select p.id, p_type, p_data
  from public.profiles p
  where p.role in ('admin', 'logistics')
    and p.id is distinct from (select auth.uid());
$$;

revoke all on function public.notify_brokered_staff(public.notification_type, jsonb) from public, anon, authenticated, service_role;

-- Those notices carry the clients' prices and the carriers' offers, and
-- notifications_select_own only asks whose they are: the platform's staff
-- reads its own with the second factor too (D46), also through Realtime. It
-- closes the same gap the admins had.
create policy notifications_select_staff_second_factor
on public.notifications
as restrictive
for select
to authenticated
using (
  coalesce((select public.auth_role()) not in ('admin', 'logistics'), true)
  or (select public.is_admin())
  or (select public.is_logistics())
);

-- Same as I6, except the offers of a brokered load go to logistics too.
create or replace function public.notify_offer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_unit uuid := (select n.business_unit_id from public.negotiations n where n.id = new.negotiation_id);
  v_brokered boolean := public.load_brokered(new.load_id);
  v_data jsonb := jsonb_build_object(
    'offerId', new.id, 'negotiationId', new.negotiation_id, 'amountCents', new.amount_cents, 'side', new.side
  ) || public.load_route_data(new.load_id);
  v_type public.notification_type;
begin
  if tg_op = 'INSERT' and new.status = 'pending' then
    if new.side = 'carrier' then
      v_type := case when new.parent_offer_id is null then 'offer_received' else 'counter_offer_received' end::public.notification_type;
      if v_brokered then
        perform public.notify_brokered_staff(v_type, v_data || jsonb_build_object('brokered', true));
      else
        perform public.notify_company(new.shipper_company_id, 'shipper', v_type, v_data);
      end if;
    else
      perform public.notify_carrier_staff(new.carrier_company_id, v_unit, 'counter_offer_received', v_data);
    end if;
  elsif tg_op = 'UPDATE' and new.status = 'accepted' and old.status <> 'accepted' then
    if new.side = 'carrier' then
      perform public.notify_carrier_staff(new.carrier_company_id, v_unit, 'offer_accepted', v_data);
    elsif v_brokered then
      perform public.notify_brokered_staff('offer_accepted', v_data || jsonb_build_object('brokered', true));
    else
      perform public.notify_company(new.shipper_company_id, 'shipper', 'offer_accepted', v_data);
    end if;
  end if;
  return null;
end;
$$;

-- Same as I6, except logistics is told too.
create or replace function public.request_brokered_load(p_load jsonb, p_target_price_cents bigint default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company_id uuid := public.auth_shipper_company_id();
  v_load public.loads;
  v_constraint text;
begin
  if v_company_id is null then
    raise exception 'only shippers can create loads' using errcode = '42501';
  end if;
  if not public.lock_company_approved(v_company_id) then
    raise exception 'company is not approved' using errcode = '42501';
  end if;
  if p_target_price_cents is not null and (p_target_price_cents <= 0 or p_target_price_cents > 10000000000) then
    raise exception 'invalid load: target price out of range' using errcode = '22023';
  end if;
  if jsonb_typeof(p_load) is distinct from 'object' then
    raise exception 'invalid load: payload must be an object' using errcode = '22023';
  end if;

  v_load := public.apply_load_payload(v_load, p_load || jsonb_build_object('proposedPriceCents', 0));
  if v_load.pickup_window_end <= clock_timestamp() then
    raise exception 'invalid load: pickup window already ended' using errcode = '22023';
  end if;
  v_load.id := gen_random_uuid();

  begin
    insert into public.loads (
      id, shipper_company_id, status, brokered,
      origin_address, origin_city, origin_state, origin_place_id, origin_lat, origin_lng,
      destination_address, destination_city, destination_state, destination_place_id, destination_lat, destination_lng,
      pickup_window_start, pickup_window_end, delivery_window_start, delivery_window_end,
      cargo_type, description, weight_kg, volume_m3, unit_type, special_requirements, proposed_price_cents, notes,
      created_by
    ) values (
      v_load.id, v_company_id, 'draft', true,
      v_load.origin_address, v_load.origin_city, v_load.origin_state, v_load.origin_place_id,
      v_load.origin_lat, v_load.origin_lng,
      v_load.destination_address, v_load.destination_city, v_load.destination_state, v_load.destination_place_id,
      v_load.destination_lat, v_load.destination_lng,
      v_load.pickup_window_start, v_load.pickup_window_end, v_load.delivery_window_start, v_load.delivery_window_end,
      v_load.cargo_type, v_load.description, v_load.weight_kg, v_load.volume_m3, v_load.unit_type,
      coalesce(v_load.special_requirements, '{}'), 0, v_load.notes,
      (select auth.uid())
    );
  exception
    when check_violation then
      get stacked diagnostics v_constraint = constraint_name;
      raise exception 'invalid load: % violated', v_constraint using errcode = '22023';
  end;

  insert into public.load_client_prices (load_id, shipper_company_id, target_price_cents)
  values (v_load.id, v_company_id, p_target_price_cents);

  perform public.notify_brokered_staff('brokered_load_requested', public.load_route_data(v_load.id));
  return v_load.id;
end;
$$;

revoke all on function public.request_brokered_load(jsonb, bigint) from public, anon;
grant execute on function public.request_brokered_load(jsonb, bigint) to authenticated;

-- Same as I6, except the admins and logistics are told that the client
-- accepted its price (the load is published with it).
create or replace function public.approve_brokered_quote(p_load_id uuid, p_client_price_cents bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_load public.loads;
  v_quote public.load_client_prices;
begin
  select * into v_load from public.loads
  where id = p_load_id and shipper_company_id = public.auth_shipper_company_id() and brokered and archived_at is null
  for update;
  if not found then
    raise exception 'load not found' using errcode = '42501';
  end if;
  select * into v_quote from public.load_client_prices where load_id = v_load.id for update;
  if not public.lock_company_approved(v_load.shipper_company_id) then
    raise exception 'company is not approved' using errcode = '42501';
  end if;
  if v_load.status <> 'draft' or v_quote.status <> 'quoted' then
    raise exception 'there is no quote to approve' using errcode = '55000';
  end if;
  if p_client_price_cents is distinct from v_quote.client_price_cents then
    raise exception 'the quote changed' using errcode = '55000';
  end if;
  if v_load.pickup_window_end <= clock_timestamp() then
    raise exception 'pickup window already ended' using errcode = '55000';
  end if;

  update public.load_client_prices
  set status = 'approved', approved_at = now(), approved_by = (select auth.uid())
  where id = v_quote.id;
  update public.loads set status = 'published', published_at = now() where id = v_load.id;
  perform public.notify_brokered_staff(
    'brokered_quote_approved',
    jsonb_build_object('amountCents', v_quote.client_price_cents) || public.load_route_data(v_load.id)
  );
end;
$$;

revoke all on function public.approve_brokered_quote(uuid, bigint) from public, anon;
grant execute on function public.approve_brokered_quote(uuid, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- Logistics quotes and negotiates as Transport
-- ---------------------------------------------------------------------------
-- Same as I6, except logistics quotes too.
create or replace function public.admin_quote_brokered_load(
  p_load_id uuid,
  p_client_price_cents bigint,
  p_carrier_price_cents bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_load public.loads;
  v_quote public.load_client_prices;
begin
  if not (public.is_admin() or public.is_logistics()) then
    raise exception 'only admins and logistics quote brokered loads' using errcode = '42501';
  end if;
  if p_client_price_cents is null or p_client_price_cents <= 0 or p_client_price_cents > 10000000000
     or p_carrier_price_cents is null or p_carrier_price_cents <= 0 or p_carrier_price_cents > 10000000000 then
    raise exception 'invalid quote: prices out of range' using errcode = '22023';
  end if;
  if p_carrier_price_cents > p_client_price_cents then
    raise exception 'invalid quote: the carrier price cannot be over the client price' using errcode = '22023';
  end if;

  select * into v_load from public.loads where id = p_load_id and brokered and archived_at is null for update;
  if not found then
    raise exception 'load not found' using errcode = 'P0002';
  end if;
  select * into v_quote from public.load_client_prices where load_id = v_load.id for update;
  if v_load.pickup_window_end <= clock_timestamp() then
    raise exception 'pickup window already ended' using errcode = '55000';
  end if;

  if v_load.status = 'draft' and v_quote.status in ('requested', 'quoted') then
    update public.loads set proposed_price_cents = p_carrier_price_cents where id = v_load.id;
    update public.load_client_prices
    set status = 'quoted', client_price_cents = p_client_price_cents, quoted_at = now(), quoted_by = (select auth.uid())
    where id = v_quote.id;
    if v_quote.client_price_cents is distinct from p_client_price_cents then
      perform public.notify_company(
        v_load.shipper_company_id, 'shipper', 'brokered_load_quoted',
        jsonb_build_object('amountCents', p_client_price_cents) || public.load_route_data(v_load.id)
      );
    end if;
  elsif v_load.status in ('published', 'negotiating') and v_quote.status = 'approved' then
    if p_client_price_cents <> v_quote.client_price_cents then
      raise exception 'the client already approved its price' using errcode = '55000';
    end if;
    update public.loads set proposed_price_cents = p_carrier_price_cents
    where id = v_load.id and proposed_price_cents <> p_carrier_price_cents;
  else
    raise exception 'cannot quote a load in status %', v_load.status using errcode = '55000';
  end if;
end;
$$;

revoke all on function public.admin_quote_brokered_load(uuid, bigint, bigint) from public, anon;
grant execute on function public.admin_quote_brokered_load(uuid, bigint, bigint) to authenticated;

-- Same as I6, except logistics answers in the name of Transport too.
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
  if found and v_brokered and (public.is_admin() or public.is_logistics()) then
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

-- Same as H1 (20261102020100_trip_internal_chat.sql), except that logistics
-- opens the conversations of the trip of a brokered load (it accepted the
-- offer); it still reads none of them.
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
     and not (public.is_logistics() and public.load_brokered(new.load_id))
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

-- ---------------------------------------------------------------------------
-- Every load of a client is brokered
-- ---------------------------------------------------------------------------
insert into public.platform_settings (key, value, description) values
  ('loads.direct_publishing', 'false',
   'Permitir que el cliente publique su carga directo a los transportistas. Apagado: toda carga pasa por Logística.')
on conflict (key) do nothing;

create function public.direct_publishing_open()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(
    (select s.value = 'true'::jsonb from public.platform_settings s where s.key = 'loads.direct_publishing'),
    false
  );
$$;

revoke all on function public.direct_publishing_open() from public, anon, authenticated, service_role;

-- Same as W1 (20261210000000_identity_base.sql), except it takes
-- loads.direct_publishing (D39-E1), a boolean.
create or replace function public.admin_set_platform_setting(p_key text, p_value jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'only admins can change platform settings' using errcode = '42501';
  end if;
  -- PostgREST sends a JSON null argument as SQL NULL: both mean JSON null.
  p_value := coalesce(p_value, 'null'::jsonb);
  case p_key
    when 'billing.pilot_mode', 'auth.phone_verification', 'loads.direct_publishing' then
      if jsonb_typeof(p_value) is distinct from 'boolean' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'billing.pilot_ends_at' then
      if jsonb_typeof(p_value) is distinct from 'null' and jsonb_typeof(p_value) is distinct from 'string' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
      if jsonb_typeof(p_value) = 'string' then
        begin
          perform (p_value #>> '{}')::timestamptz;
        exception when others then
          raise exception 'invalid value for %', p_key using errcode = '22023';
        end;
      end if;
    when 'billing.enforcement' then
      if jsonb_typeof(p_value) is distinct from 'string' or (p_value #>> '{}') not in ('off', 'notice', 'block') then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'support.whatsapp' then
      -- E.164 as packages/shared/src/phone.ts (E164_PATTERN); the apps build
      -- https://wa.me/<digits> from it.
      if jsonb_typeof(p_value) is distinct from 'null'
         and (jsonb_typeof(p_value) is distinct from 'string'
              or (p_value #>> '{}') !~ '^\+[1-9][0-9]{7,14}$') then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'support.hours' then
      if jsonb_typeof(p_value) = 'string' then
        -- Trimmed of any whitespace, as String.prototype.trim in the apps.
        p_value := to_jsonb(regexp_replace(p_value #>> '{}', '^\s+|\s+$', '', 'g'));
        -- And at least one character shows, not only invisible ones.
        if char_length(p_value #>> '{}') not between 1 and 200
           or (p_value #>> '{}') !~ (
                '[^'
                '\u0001-\u0020\u007F-\u00A0\u00AD\u034F\u061C\u115F\u1160\u1680\u17B4\u17B5'
                '\u180B-\u180F\u2000-\u200F\u2028-\u202F\u205F-\u206F\u2800\u3000\u3164'
                '\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\U0001BCA0-\U0001BCA3\U0001D173-\U0001D17A'
                '\U000E0000-\U000E007F\U000E0100-\U000E01EF'
                ']') then
          raise exception 'invalid value for %', p_key using errcode = '22023';
        end if;
      elsif jsonb_typeof(p_value) is distinct from 'null' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'freight.commission_bps' then
      if not public.freight_is_valid_commission(p_value) then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'freight.quick_pay_fee_bps' then
      if not public.freight_is_valid_quick_pay_fee(p_value) then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'freight.quick_pay_exposure_limit_cents' then
      if not public.freight_is_valid_exposure_limit(p_value) then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'fulmis.rfc', 'fulmis.legal_name', 'fulmis.tax_regime', 'fulmis.zip' then
      if jsonb_typeof(p_value) = 'string' then
        p_value := to_jsonb(regexp_replace(p_value #>> '{}', '^\s+|\s+$', '', 'g'));
        if p_key = 'fulmis.rfc' then
          p_value := to_jsonb(upper(p_value #>> '{}'));
        end if;
        if (p_key = 'fulmis.rfc' and (p_value #>> '{}') !~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$')
           or (p_key = 'fulmis.legal_name' and char_length(p_value #>> '{}') not between 1 and 300)
           or (p_key = 'fulmis.tax_regime' and (p_value #>> '{}') !~ '^[0-9]{3}$')
           or (p_key = 'fulmis.zip' and (p_value #>> '{}') !~ '^[0-9]{5}$') then
          raise exception 'invalid value for %', p_key using errcode = '22023';
        end if;
      elsif jsonb_typeof(p_value) is distinct from 'null' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'route_deviation.road_km', 'route_deviation.approximate_km' then
      -- T5: km from the trace beyond which a position is off the route.
      if jsonb_typeof(p_value) is distinct from 'number' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
      if (p_value #>> '{}')::numeric not between 1 and 100
         or (p_value #>> '{}')::numeric <> round((p_value #>> '{}')::numeric, 1) then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    else
      raise exception 'unknown setting' using errcode = '22023';
  end case;

  update public.platform_settings
  set value = p_value, updated_by = (select auth.uid()), updated_at = now()
  where key = p_key;
  if not found then
    insert into public.platform_settings (key, value, updated_by) values (p_key, p_value, (select auth.uid()));
  end if;
end;
$$;

revoke all on function public.admin_set_platform_setting(text, jsonb) from public, anon;
grant execute on function public.admin_set_platform_setting(text, jsonb) to authenticated;

-- Same as I6, except it is closed while loads.direct_publishing is off.
create or replace function public.publish_load(p_load_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_load public.loads;
begin
  -- Filtering by owner in the WHERE clause means other companies' loads are
  -- never locked by this call.
  select * into v_load from public.loads
  where id = p_load_id and shipper_company_id = public.auth_shipper_company_id()
  for update;
  if not found then
    raise exception 'load not found' using errcode = '42501';
  end if;
  if v_load.brokered then
    raise exception 'a brokered load is published when its quote is approved' using errcode = '55000';
  end if;
  if not public.lock_company_approved(v_load.shipper_company_id) then
    raise exception 'company is not approved' using errcode = '42501';
  end if;
  -- D39-E1: every load of a client goes through Logística. The detail is the
  -- stable code the web maps.
  if not public.direct_publishing_open() then
    raise exception 'direct publishing is closed' using errcode = '55000', detail = 'direct_publishing_closed';
  end if;
  if v_load.status <> 'draft' then
    raise exception 'cannot publish a load in status %', v_load.status using errcode = '55000';
  end if;
  if v_load.pickup_window_end <= clock_timestamp() then
    raise exception 'pickup window already ended' using errcode = '22023';
  end if;

  update public.loads set status = 'published', published_at = now() where id = v_load.id;
end;
$$;

revoke all on function public.publish_load(uuid) from public, anon;
grant execute on function public.publish_load(uuid) to authenticated;

-- The client sends a draft it already has (D48) to the platform: the checks of
-- request_brokered_load on the stored load. Its price stops being a rate (the
-- carriers' one is set by the quote) and p_target_price_cents is what the
-- client would pay, or null ("Por cotizar"). A draft has no negotiations, so
-- nobody read it as a direct load. From here on it is like any other brokered
-- load, and it never goes back.
create function public.request_brokered_draft(p_load_id uuid, p_target_price_cents bigint default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_load public.loads;
begin
  select * into v_load from public.loads
  where id = p_load_id and shipper_company_id = public.auth_shipper_company_id() and archived_at is null
  for update;
  if not found then
    raise exception 'load not found' using errcode = '42501';
  end if;
  if not public.lock_company_approved(v_load.shipper_company_id) then
    raise exception 'company is not approved' using errcode = '42501';
  end if;
  if v_load.brokered then
    raise exception 'the load was already sent to the platform' using errcode = '55000';
  end if;
  if v_load.status <> 'draft' then
    raise exception 'cannot send a load in status %', v_load.status using errcode = '55000';
  end if;
  if p_target_price_cents is not null and (p_target_price_cents <= 0 or p_target_price_cents > 10000000000) then
    raise exception 'invalid load: target price out of range' using errcode = '22023';
  end if;
  if v_load.pickup_window_end <= clock_timestamp() then
    raise exception 'invalid load: pickup window already ended' using errcode = '22023';
  end if;

  update public.loads set brokered = true, proposed_price_cents = 0 where id = v_load.id;
  insert into public.load_client_prices (load_id, shipper_company_id, target_price_cents)
  values (v_load.id, v_load.shipper_company_id, p_target_price_cents);

  perform public.notify_brokered_staff('brokered_load_requested', public.load_route_data(v_load.id));
end;
$$;

revoke all on function public.request_brokered_draft(uuid, bigint) from public, anon;
grant execute on function public.request_brokered_draft(uuid, bigint) to authenticated;

comment on column public.loads.brokered is
  'Sent by the client to the platform (D39): Transport sets the client''s price (load_client_prices) and publishes it at proposed_price_cents, the carriers'' rate. Only a draft becomes brokered (request_brokered_draft); it never goes back.';
