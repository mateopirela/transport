-- N10 · The client corrects a load before it is contracted (df1ca502 §8;
-- docs/plan-ola-n.md §2, N-D26 to N-D33 of docs/decisiones.md).
--
--   * correct_load is the only way to edit a load already sent to Logística. It
--     needs loads.send and works until the load is contracted.
--   * load_change_list says what changed, from what to what, and which changes
--     Logística must review (`review`): all that a carrier reads or that prices
--     the work. The tolls, the target price and the notes for the manager do not.
--   * A change to review withdraws the price: whatever was quoted or accepted is
--     erased, the load goes back to a draft waiting for a quote, and the pending
--     offers of the carriers are closed. An accepted price never covers work the
--     client did not accept it for.
--   * load_client_prices.revision counts the corrections. The quote, its approval
--     and the next correction name the one they were read with, so none lands on
--     a load that changed meanwhile. A caller that names none means revision 1:
--     it only works on a load never corrected.
--   * negotiations.load_changed_at: the negotiation is of the load before the
--     change. Until its carrier offers again it opens nothing: the rule of N3
--     decides again who sees the load, may offer and is told about it.
--   * load_changes is the history. No API role reads or writes the table;
--     Logística reads it through logistics_load_changes.
--
-- Lock order, the same as everywhere: load, load_client_prices, companies, offers.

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

-- The same for a change of arguments or of returned columns, which needs the
-- function dropped first. The grants are the ones all of these had.
create or replace function pg_temp.recreate_function(p_function regprocedure, p_from text[], p_to text[])
returns void
language plpgsql
as $$
declare
  v_def text := pg_get_functiondef(p_function);
  v_comment text := obj_description(p_function::oid, 'pg_proc');
  v_name text := (select p.proname from pg_proc p where p.oid = p_function::oid);
  v_new regprocedure;
begin
  for i in 1 .. cardinality(p_from) loop
    if (length(v_def) - length(replace(v_def, p_from[i], ''))) / length(p_from[i]) <> 1 then
      raise exception '% does not have once "%"', p_function, p_from[i];
    end if;
    v_def := replace(v_def, p_from[i], p_to[i]);
  end loop;
  execute 'drop function ' || p_function::text;
  execute v_def;
  select p.oid::regprocedure into strict v_new
  from pg_proc p where p.proname = v_name and p.pronamespace = 'public'::regnamespace;
  execute format('revoke all on function %s from public, anon', v_new);
  execute format('grant execute on function %s to authenticated, service_role', v_new);
  if v_comment is not null then
    execute format('comment on function %s is %L', v_new, v_comment);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. Columns and the history
-- ---------------------------------------------------------------------------
alter table public.load_client_prices
  add column revision integer not null default 1,
  add column reopened_at timestamptz,
  add constraint load_client_prices_revision_positive check (revision >= 1);

comment on column public.load_client_prices.revision is
  'N10: 1 plus the corrections of the client since it sent the load. Who quotes, approves or corrects names the one they read.';
comment on column public.load_client_prices.reopened_at is
  'N10: when a correction last withdrew a price already quoted or accepted.';

alter table public.negotiations add column load_changed_at timestamptz;

comment on column public.negotiations.load_changed_at is
  'N10: the client changed the load after this negotiation. It no longer opens the load; a new offer clears it.';

create table public.load_changes (
  id uuid primary key default gen_random_uuid(),
  load_id uuid not null references public.loads (id) on delete cascade,
  changed_by uuid references auth.users (id) on delete set null,
  changed_at timestamptz not null default now(),
  -- The revision of the load after this change.
  revision integer not null,
  load_status_before public.load_status not null,
  quote_status_before public.brokered_quote_status,
  -- [{"field", "from", "to", "review"}], as load_change_list returns it.
  changes jsonb not null,
  -- The change withdrew a quoted or accepted price, and which one.
  price_withdrawn boolean not null default false,
  client_price_before_cents bigint,
  carrier_price_before_cents bigint,
  offers_closed integer not null default 0,
  constraint load_changes_revision_key unique (load_id, revision),
  constraint load_changes_not_empty check (jsonb_typeof(changes) = 'array' and jsonb_array_length(changes) > 0),
  constraint load_changes_offers_closed check (offers_closed >= 0)
);

create index load_changes_changed_by_idx on public.load_changes (changed_by);

comment on table public.load_changes is
  'N10: what the client changed in a load after sending it: from what to what, who and when. Closed to every API role; logistics_load_changes reads it.';

alter table public.load_changes enable row level security;
revoke all on public.load_changes from public, anon, authenticated, service_role;

-- A person corrects a load a few times; this stops a script from sending
-- notices in bulk.
select pg_temp.patch_function(
  'public.rate_limit_policy(text)',
  '(''create_load'', ''rpc'', 30, 60),',
  '(''create_load'', ''rpc'', 30, 60),
    (''correct_load'', ''rpc'', 20, 60),', 1);

create trigger load_changes_rate_limit
before insert on public.load_changes
for each row execute function public.enforce_rate_limit('correct_load');

-- ---------------------------------------------------------------------------
-- 2. What changed
-- ---------------------------------------------------------------------------
-- `review`: Logística has to look at the load again. Every column a carrier
-- reads is one, so no carrier ever sees a published load change under it.
create function public.load_change_list(
  p_old public.loads, p_old_details public.load_private_details,
  p_new public.loads, p_new_details public.load_private_details
)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object('field', c.field, 'from', c.a, 'to', c.b, 'review', c.review) order by c.ord
    ) filter (where c.a is distinct from c.b),
    '[]'
  )
  from (values
    (1, 'origin', true,
     jsonb_build_object('address', p_old.origin_address, 'city', p_old.origin_city, 'state', p_old.origin_state,
       'lat', round(p_old.origin_lat::numeric, 5), 'lng', round(p_old.origin_lng::numeric, 5)),
     jsonb_build_object('address', p_new.origin_address, 'city', p_new.origin_city, 'state', p_new.origin_state,
       'lat', round(p_new.origin_lat::numeric, 5), 'lng', round(p_new.origin_lng::numeric, 5))),
    (2, 'destination', true,
     jsonb_build_object('address', p_old.destination_address, 'city', p_old.destination_city,
       'state', p_old.destination_state,
       'lat', round(p_old.destination_lat::numeric, 5), 'lng', round(p_old.destination_lng::numeric, 5)),
     jsonb_build_object('address', p_new.destination_address, 'city', p_new.destination_city,
       'state', p_new.destination_state,
       'lat', round(p_new.destination_lat::numeric, 5), 'lng', round(p_new.destination_lng::numeric, 5))),
    (3, 'pickup_window', true,
     jsonb_build_object('start', p_old.pickup_window_start, 'end', p_old.pickup_window_end),
     jsonb_build_object('start', p_new.pickup_window_start, 'end', p_new.pickup_window_end)),
    (4, 'delivery_window', true,
     jsonb_build_object('start', p_old.delivery_window_start, 'end', p_old.delivery_window_end),
     jsonb_build_object('start', p_new.delivery_window_start, 'end', p_new.delivery_window_end)),
    (5, 'cargo_type', true, to_jsonb(p_old.cargo_type), to_jsonb(p_new.cargo_type)),
    (6, 'description', true, to_jsonb(p_old.description), to_jsonb(p_new.description)),
    (7, 'weight_kg', true, to_jsonb(p_old.weight_kg), to_jsonb(p_new.weight_kg)),
    (8, 'volume_m3', true, to_jsonb(p_old.volume_m3), to_jsonb(p_new.volume_m3)),
    (9, 'unit', true,
     jsonb_build_object('unitType', p_old.unit_type, 'truckType', p_old.truck_type, 'bodyType', p_old.body_type,
       'bodyLengthFt', p_old.body_length_ft, 'doubleTrailer', p_old.double_trailer,
       'axleConfiguration', p_old.axle_configuration),
     jsonb_build_object('unitType', p_new.unit_type, 'truckType', p_new.truck_type, 'bodyType', p_new.body_type,
       'bodyLengthFt', p_new.body_length_ft, 'doubleTrailer', p_new.double_trailer,
       'axleConfiguration', p_new.axle_configuration)),
    (10, 'loading_minutes', true, to_jsonb(p_old.loading_minutes), to_jsonb(p_new.loading_minutes)),
    (11, 'unloading_minutes', true, to_jsonb(p_old.unloading_minutes), to_jsonb(p_new.unloading_minutes)),
    (12, 'special_requirements', true, to_jsonb(p_old.special_requirements), to_jsonb(p_new.special_requirements)),
    (13, 'requirements_text', true, to_jsonb(p_old_details.requirements_text), to_jsonb(p_new_details.requirements_text)),
    (14, 'declared_value_cents', true,
     to_jsonb(p_old_details.declared_value_cents), to_jsonb(p_new_details.declared_value_cents)),
    (15, 'insurance_requirements', true,
     to_jsonb(p_old_details.insurance_requirements), to_jsonb(p_new_details.insurance_requirements)),
    (16, 'manager_notes', false, to_jsonb(p_old_details.manager_notes), to_jsonb(p_new_details.manager_notes)),
    (17, 'tolls_cents', false, to_jsonb(p_old_details.tolls_cents), to_jsonb(p_new_details.tolls_cents))
  ) as c (ord, field, review, a, b);
$$;

comment on function public.load_change_list(public.loads, public.load_private_details, public.loads, public.load_private_details) is
  'N10: the fields that differ between two versions of a load, with both values and whether Logística has to review it.';

revoke all on function public.load_change_list(public.loads, public.load_private_details, public.loads, public.load_private_details)
  from public, anon, authenticated;

create function public.load_changes_need_review(p_changes jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select exists (select 1 from jsonb_array_elements(p_changes) c where (c ->> 'review')::boolean);
$$;

revoke all on function public.load_changes_need_review(jsonb) from public, anon, authenticated;

-- A form sends back what it showed: minutes without seconds, line breaks as
-- \r\n, the requirements in its own order. None of that is a change.
create function public.keep_unchanged_load_values(p_old public.loads, p_new public.loads)
returns public.loads
language plpgsql
stable
set search_path = ''
as $$
begin
  if date_trunc('minute', p_new.pickup_window_start) = date_trunc('minute', p_old.pickup_window_start) then
    p_new.pickup_window_start := p_old.pickup_window_start;
  end if;
  if date_trunc('minute', p_new.pickup_window_end) = date_trunc('minute', p_old.pickup_window_end) then
    p_new.pickup_window_end := p_old.pickup_window_end;
  end if;
  if date_trunc('minute', p_new.delivery_window_start) = date_trunc('minute', p_old.delivery_window_start) then
    p_new.delivery_window_start := p_old.delivery_window_start;
  end if;
  if date_trunc('minute', p_new.delivery_window_end) = date_trunc('minute', p_old.delivery_window_end) then
    p_new.delivery_window_end := p_old.delivery_window_end;
  end if;
  if replace(p_new.description, e'\r\n', e'\n') = replace(p_old.description, e'\r\n', e'\n') then
    p_new.description := p_old.description;
  end if;
  if p_new.special_requirements @> p_old.special_requirements
     and p_new.special_requirements <@ p_old.special_requirements then
    p_new.special_requirements := p_old.special_requirements;
  end if;
  return p_new;
end;
$$;

revoke all on function public.keep_unchanged_load_values(public.loads, public.loads) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. What hangs from the load
-- ---------------------------------------------------------------------------
-- Closes the pending offers of a load that changed, whichever side made them,
-- tells their carriers (with p_route, the route they offered for) and marks
-- every negotiation as of the load before. Its margin approvals fall with the
-- offers (offers_void_margin_approvals). The caller holds the load.
create function public.close_offers_of_changed_load(p_load_id uuid, p_route jsonb)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_offer record;
  v_closed integer := 0;
begin
  for v_offer in
    update public.offers o
    set status = 'rejected', status_reason = 'load_changed',
        responded_by = (select auth.uid()), responded_at = now()
    where o.load_id = p_load_id and o.status = 'pending'
    returning o.negotiation_id, o.carrier_company_id
  loop
    v_closed := v_closed + 1;
    perform public.notify_carrier_staff(
      v_offer.carrier_company_id,
      (select n.business_unit_id from public.negotiations n where n.id = v_offer.negotiation_id),
      'load_changed',
      p_route || jsonb_build_object('negotiationId', v_offer.negotiation_id)
    );
  end loop;
  update public.negotiations set load_changed_at = now() where load_id = p_load_id;
  return v_closed;
end;
$$;

revoke all on function public.close_offers_of_changed_load(uuid, jsonb) from public, anon, authenticated;

-- The line of the client's team history (N8).
create function public.log_load_correction(p_load public.loads)
returns void
language sql
set search_path = ''
as $$
  insert into public.audit_log (actor_id, action, table_name, record_id, company_id, new_data)
  values ((select auth.uid()), 'update', 'loads', p_load.id, p_load.shipper_company_id,
          jsonb_build_object('client_event', 'load_corrected'));
$$;

revoke all on function public.log_load_correction(public.loads) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. The correction
-- ---------------------------------------------------------------------------
-- Answers:
--   unchanged   nothing differs; nothing was written.
--   saved       saved; the price, if any, stands.
--   review      saved; Logística, which had not quoted it, was told.
--   withdrawn   saved; the price fell and the load waits for a new quote.
-- A change that would withdraw a price needs p_accept_new_quote: without it
-- nothing is written and the caller has to ask the person first.
create function public.correct_load(
  p_load_id uuid,
  p_load jsonb,
  p_revision integer,
  p_target_price_cents bigint default null,
  p_accept_new_quote boolean default false
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payload jsonb;
  v_key text;
  v_old public.loads;
  v_new public.loads;
  v_old_details public.load_private_details;
  v_new_details public.load_private_details;
  v_quote public.load_client_prices;
  v_sees_prices boolean := public.auth_client_company_id('loads.view', 'payments.view') is not null;
  v_target bigint;
  v_changes jsonb;
  v_review boolean;
  v_withdraw boolean;
  v_route jsonb;
  v_closed integer := 0;
  v_constraint text;
begin
  select * into v_old from public.loads
  where id = p_load_id and shipper_company_id = public.auth_client_company_id('loads.send') and archived_at is null
  for update;
  if not found then
    raise exception 'load not found' using errcode = '42501';
  end if;
  if not v_old.brokered then
    raise exception 'the load was not sent to the platform' using errcode = '55000';
  end if;
  select * into strict v_quote from public.load_client_prices where load_id = v_old.id for update;
  if v_old.status not in ('draft', 'published', 'negotiating') then
    raise exception 'cannot edit a load in status %', v_old.status using errcode = '55000';
  end if;
  if not public.lock_company_approved(v_old.shipper_company_id) then
    raise exception 'company is not approved' using errcode = '42501';
  end if;
  if p_revision is distinct from v_quote.revision then
    raise exception 'the load changed since it was read' using errcode = '55000';
  end if;
  if p_target_price_cents is not null and (p_target_price_cents <= 0 or p_target_price_cents > 10000000000) then
    raise exception 'invalid load: target price out of range' using errcode = '22023';
  end if;

  -- The price of the payload is of a load without Logística, and `notes` of a
  -- form from before N2: neither is written here.
  v_payload := case when jsonb_typeof(p_load) = 'object' then p_load - 'proposedPriceCents' - 'notes' else p_load end;
  -- One kind of line break, so sending the same text back is not a change.
  foreach v_key in array array['requirementsText', 'managerNotes', 'insuranceRequirements'] loop
    if jsonb_typeof(v_payload -> v_key) = 'string' then
      v_payload := jsonb_set(v_payload, array[v_key], to_jsonb(replace(v_payload ->> v_key, e'\r\n', e'\n')));
    end if;
  end loop;
  v_new := public.keep_unchanged_load_values(v_old, public.apply_load_payload(v_old, v_payload));
  v_new.proposed_price_cents := v_old.proposed_price_cents;
  v_new.notes := v_old.notes;
  if v_new.pickup_window_end <= clock_timestamp() then
    raise exception 'invalid load: pickup window already ended' using errcode = '22023';
  end if;

  -- Whoever does not see the prices (client_loads: either key opens them)
  -- cannot change the target either, nor learn it from the check of the tolls. An accepted price has
  -- replaced the target.
  v_target := case when v_sees_prices and v_quote.status <> 'approved'
    then p_target_price_cents else v_quote.target_price_cents end;

  select * into v_old_details from public.load_private_details where load_id = v_old.id;
  begin
    update public.loads
    set origin_address = v_new.origin_address,
        origin_city = v_new.origin_city,
        origin_state = v_new.origin_state,
        origin_place_id = v_new.origin_place_id,
        origin_lat = v_new.origin_lat,
        origin_lng = v_new.origin_lng,
        destination_address = v_new.destination_address,
        destination_city = v_new.destination_city,
        destination_state = v_new.destination_state,
        destination_place_id = v_new.destination_place_id,
        destination_lat = v_new.destination_lat,
        destination_lng = v_new.destination_lng,
        pickup_window_start = v_new.pickup_window_start,
        pickup_window_end = v_new.pickup_window_end,
        delivery_window_start = v_new.delivery_window_start,
        delivery_window_end = v_new.delivery_window_end,
        cargo_type = v_new.cargo_type,
        description = v_new.description,
        weight_kg = v_new.weight_kg,
        volume_m3 = v_new.volume_m3,
        unit_type = v_new.unit_type,
        special_requirements = v_new.special_requirements,
        truck_type = v_new.truck_type,
        body_type = v_new.body_type,
        body_length_ft = v_new.body_length_ft,
        double_trailer = v_new.double_trailer,
        axle_configuration = v_new.axle_configuration,
        loading_minutes = v_new.loading_minutes,
        unloading_minutes = v_new.unloading_minutes
    where id = v_old.id;
  exception
    when check_violation then
      get stacked diagnostics v_constraint = constraint_name;
      raise exception 'invalid load: % violated', v_constraint using errcode = '22023';
  end;
  -- Under an accepted price the target says nothing: the tolls are checked
  -- against that price below.
  perform public.save_load_private_details(
    v_old.id, v_payload,
    case when v_sees_prices and v_quote.status <> 'approved' then coalesce(v_target, 0) else 0 end);

  -- Read again: a number is compared as its column keeps it.
  select * into v_new from public.loads where id = v_old.id;
  select * into v_new_details from public.load_private_details where load_id = v_old.id;
  v_old_details.requirements_text := replace(v_old_details.requirements_text, e'\r\n', e'\n');
  v_old_details.insurance_requirements := replace(v_old_details.insurance_requirements, e'\r\n', e'\n');
  v_old_details.manager_notes := replace(v_old_details.manager_notes, e'\r\n', e'\n');
  v_changes := public.load_change_list(v_old, v_old_details, v_new, v_new_details);
  if v_target is distinct from v_quote.target_price_cents then
    v_changes := v_changes || jsonb_build_object(
      'field', 'target_price_cents', 'from', v_quote.target_price_cents, 'to', v_target, 'review', false);
  end if;
  if v_changes = '[]' then
    return 'unchanged';
  end if;

  v_review := public.load_changes_need_review(v_changes);
  v_withdraw := v_review and v_quote.status in ('quoted', 'approved');
  if v_withdraw and not coalesce(p_accept_new_quote, false) then
    raise exception 'the change needs a new quote' using errcode = '55000';
  end if;
  -- The tolls are inside the price that stands.
  if not v_withdraw and v_sees_prices and v_quote.status in ('quoted', 'approved') then
    perform public.assert_tolls_in_price(v_new_details.tolls_cents, v_quote.client_price_cents);
  end if;

  if v_withdraw then
    -- The carriers offered for the load before: with the route they know.
    v_route := jsonb_build_object(
      'loadId', v_old.id, 'originCity', v_old.origin_city, 'destinationCity', v_old.destination_city);
    if v_old.status <> 'draft' then
      v_closed := public.close_offers_of_changed_load(v_old.id, v_route);
    end if;
    update public.loads
    set status = 'draft', published_at = null, proposed_price_cents = 0
    where id = v_old.id;
    update public.load_client_prices
    set status = 'requested', client_price_cents = null, quoted_at = null, quoted_by = null,
        approved_at = null, approved_by = null, reopened_at = now(),
        target_price_cents = case when v_quote.status = 'approved' then null else v_target end,
        revision = v_quote.revision + 1
    where id = v_quote.id;
  else
    update public.load_client_prices
    set target_price_cents = v_target, revision = v_quote.revision + 1
    where id = v_quote.id;
  end if;

  insert into public.load_changes (
    load_id, changed_by, revision, load_status_before, quote_status_before, changes, price_withdrawn,
    client_price_before_cents, carrier_price_before_cents, offers_closed
  ) values (
    v_old.id, (select auth.uid()), v_quote.revision + 1, v_old.status, v_quote.status, v_changes, v_withdraw,
    case when v_withdraw then v_quote.client_price_cents end,
    case when v_withdraw then nullif(v_old.proposed_price_cents, 0) end,
    v_closed
  );
  perform public.log_load_correction(v_old);
  if v_review then
    perform public.notify_brokered_staff(
      'brokered_load_changed',
      jsonb_build_object('brokered', true, 'priceWithdrawn', v_withdraw) || public.load_route_data(v_old.id)
    );
  end if;

  return case when v_withdraw then 'withdrawn' when v_review then 'review' else 'saved' end;
end;
$$;

comment on function public.correct_load(uuid, jsonb, integer, bigint, boolean) is
  'N10: the client (loads.send) corrects a load it sent to Logística, until it is contracted. A change to review withdraws '
  'the quoted or accepted price (only with p_accept_new_quote), unpublishes the load and closes its offers. Answers '
  'unchanged, saved, review or withdrawn.';

revoke all on function public.correct_load(uuid, jsonb, integer, bigint, boolean) from public, anon;
grant execute on function public.correct_load(uuid, jsonb, integer, bigint, boolean) to authenticated, service_role;

-- The loads published to carriers without Logística, from before N4: they are
-- still edited in place, but nobody accepts an offer made for other work.
select pg_temp.patch_function(
  'public.update_load(uuid, jsonb)',
  'declare
  v_load public.loads;',
  'declare
  v_load public.loads;
  v_old public.loads;
  v_old_details public.load_private_details;
  v_new_details public.load_private_details;
  v_changes jsonb;
  v_closed integer := 0;', 1);
select pg_temp.patch_function(
  'public.update_load(uuid, jsonb)',
  '  v_load := public.apply_load_payload(v_load, p_load);',
  '  v_old := v_load;
  select * into v_old_details from public.load_private_details where load_id = v_load.id;
  v_load := public.keep_unchanged_load_values(v_old, public.apply_load_payload(v_load, p_load));', 1);
select pg_temp.patch_function(
  'public.update_load(uuid, jsonb)',
  'raise exception ''invalid load: % violated'', v_constraint using errcode = ''22023'';
  end;',
  'raise exception ''invalid load: % violated'', v_constraint using errcode = ''22023'';
  end;

  if v_old.status = ''draft'' then
    return;
  end if;
  select * into v_load from public.loads where id = v_old.id;
  select * into v_new_details from public.load_private_details where load_id = v_old.id;
  v_changes := public.load_change_list(v_old, v_old_details, v_load, v_new_details);
  if v_changes = ''[]'' then
    return;
  end if;
  if public.load_changes_need_review(v_changes) then
    v_closed := public.close_offers_of_changed_load(v_old.id, jsonb_build_object(
      ''loadId'', v_old.id, ''originCity'', v_old.origin_city, ''destinationCity'', v_old.destination_city));
    perform public.sync_load_negotiation_status(v_old.id);
  end if;
  insert into public.load_changes (load_id, changed_by, revision, load_status_before, changes, offers_closed)
  values (v_old.id, (select auth.uid()),
          (select count(*) + 2 from public.load_changes c where c.load_id = v_old.id), v_old.status, v_changes, v_closed);
  perform public.log_load_correction(v_old);', 1);

-- ---------------------------------------------------------------------------
-- 5. The quote, its approval and an offer name what they were read with
-- ---------------------------------------------------------------------------
select pg_temp.recreate_function(
  'public.admin_quote_brokered_load(uuid, bigint, bigint)',
  array[
    'p_carrier_price_cents bigint)',
    'where load_id = v_load.id for update;'
  ],
  array[
    'p_carrier_price_cents bigint, p_revision integer default 1)',
    'where load_id = v_load.id for update;
  if p_revision is distinct from v_quote.revision then
    raise exception ''the load changed since it was read'' using errcode = ''55000'';
  end if;'
  ]);

select pg_temp.recreate_function(
  'public.approve_brokered_quote(uuid, bigint)',
  array[
    'p_client_price_cents bigint)',
    'where load_id = v_load.id for update;'
  ],
  array[
    'p_client_price_cents bigint, p_revision integer default 1)',
    'where load_id = v_load.id for update;
  if p_revision is distinct from v_quote.revision then
    raise exception ''the load changed since it was read'' using errcode = ''55000'';
  end if;'
  ]);

select pg_temp.recreate_function(
  'public.reject_brokered_quote(uuid, bigint, text)',
  array[
    'p_reason text DEFAULT NULL::text)',
    'where load_id = v_load.id for update;'
  ],
  array[
    'p_reason text DEFAULT NULL::text, p_revision integer default 1)',
    'where load_id = v_load.id for update;
  if p_revision is distinct from v_quote.revision then
    raise exception ''the load changed since it was read'' using errcode = ''55000'';
  end if;'
  ]);

-- p_published_at: when the load the carrier read was published. A load that
-- went back to Logística and was published again is another one: whoever does
-- not say which it read (an app from before) cannot offer on it.
select pg_temp.recreate_function(
  'public.make_offer(uuid, bigint, text, uuid, uuid)',
  array[
    'p_business_unit_id uuid DEFAULT NULL::uuid)',
    'and n.carrier_company_id = v_carrier_id and public.can_operate_unit(n.business_unit_id)',
    'if v_negotiation.id is null and not public.load_reaches_company(v_load.id, v_carrier_id) then',
    '  if v_load.pickup_window_end <= clock_timestamp() then',
    'do update set updated_at = now()'
  ],
  array[
    'p_business_unit_id uuid DEFAULT NULL::uuid, p_published_at timestamp with time zone DEFAULT NULL::timestamp with time zone)',
    'and n.carrier_company_id = v_carrier_id and public.can_operate_unit(n.business_unit_id)
            and n.load_changed_at is null',
    'if (v_negotiation.id is null or v_negotiation.load_changed_at is not null)
     and not public.load_reaches_company(v_load.id, v_carrier_id) then',
    '  if (p_published_at is not null and p_published_at is distinct from v_load.published_at)
     or (p_published_at is null and exists (
       select 1 from public.load_client_prices p where p.load_id = v_load.id and p.reopened_at is not null
     )) then
    raise exception ''the load changed since it was read'' using errcode = ''55000'';
  end if;
  if v_load.pickup_window_end <= clock_timestamp() then',
    'do update set updated_at = now(), load_changed_at = null'
  ]);

-- The same for an offer the admin writes in the name of a carrier.
select pg_temp.recreate_function(
  'public.admin_create_offer(uuid, uuid, bigint, text, uuid, boolean)',
  array[
    'p_accept boolean DEFAULT false)',
    '  perform public.assert_pickup_open(v_load.id);',
    'do update set updated_at = now()'
  ],
  array[
    'p_accept boolean DEFAULT false, p_published_at timestamp with time zone DEFAULT NULL::timestamp with time zone)',
    '  if (p_published_at is not null and p_published_at is distinct from v_load.published_at)
     or (p_published_at is null and exists (
       select 1 from public.load_client_prices p where p.load_id = v_load.id and p.reopened_at is not null
     )) then
    raise exception ''the load changed since it was read'' using errcode = ''55000'';
  end if;
  perform public.assert_pickup_open(v_load.id);',
    'do update set updated_at = now(), load_changed_at = null'
  ]);

-- ---------------------------------------------------------------------------
-- 6. A negotiation of the load before opens nothing
-- ---------------------------------------------------------------------------
alter policy loads_select on public.loads
using (
  shipper_company_id = (select public.auth_shipper_company_id())
  or (select public.is_admin())
  or (
    (select public.auth_carrier_company_id()) is not null
    and (
      (
        status in ('published', 'negotiating')
        and archived_at is null
        and (select public.is_company_approved())
        and id = any ((select public.auth_reached_load_ids())::uuid[])
      )
      or (
        (carrier_company_id is null or carrier_company_id = (select public.auth_carrier_company_id()))
        and exists (
          select 1 from public.negotiations n
          where n.load_id = loads.id
            and n.carrier_company_id = (select public.auth_carrier_company_id())
            and n.load_changed_at is null
            and (
              n.carrier_company_id = (select public.auth_fleet_company_id())
              or n.business_unit_id = any ((select public.auth_business_unit_ids())::uuid[])
            )
        )
      )
      or (
        carrier_company_id = (select public.auth_carrier_company_id())
        and exists (
          select 1 from public.trips t
          where t.load_id = loads.id
            and t.business_unit_id = any ((select public.auth_business_unit_ids())::uuid[])
        )
      )
    )
  )
  or (
    (select public.auth_operator_id()) is not null
    and exists (
      select 1 from public.trips t
      where t.load_id = loads.id and t.operator_id = (select public.auth_operator_id())
    )
  )
);

-- Published again, it is suggested and announced to who negotiated it before.
select pg_temp.patch_function(
  'public.match_pairs(uuid, uuid, numeric, uuid)',
  'where n.load_id = l.id and n.carrier_company_id = s.company_id',
  'where n.load_id = l.id and n.carrier_company_id = s.company_id and n.load_changed_at is null', 1);

select pg_temp.patch_function(
  'public.create_share_link(public.share_link_kind, uuid, uuid, integer)',
  'where n.load_id = l.id and n.carrier_company_id = v_company_id',
  'where n.load_id = l.id and n.carrier_company_id = v_company_id
                          and n.load_changed_at is null', 1);

-- The links to a load under review open again when it is published.
select pg_temp.patch_function(
  'public.open_internal_share(text)',
  'where l.id = v_link.load_id
    and l.archived_at is null',
  'where l.id = v_link.load_id
    and l.archived_at is null
    and l.status <> ''draft''', 1);
select pg_temp.patch_function(
  'public.open_internal_share(text)',
  'where n.load_id = l.id and n.carrier_company_id = v_link.company_id',
  'where n.load_id = l.id and n.carrier_company_id = v_link.company_id
                   and n.load_changed_at is null', 1);
select pg_temp.patch_function(
  'public.public_shared_load(text)',
  'where l.id = v_link.load_id and l.archived_at is null',
  'where l.id = v_link.load_id and l.archived_at is null
    and l.status <> ''draft''', 1);

-- ---------------------------------------------------------------------------
-- 7. What each side reads
-- ---------------------------------------------------------------------------
select pg_temp.recreate_function(
  'public.client_loads()',
  array['insurance_requirements text)', 'v.insurance_requirements
  from'],
  array['insurance_requirements text, revision integer, reopened_at timestamp with time zone)',
        'v.insurance_requirements,
    p.revision, p.reopened_at
  from']);

select pg_temp.recreate_function(
  'public.admin_brokered_loads()',
  array['requested_at timestamp with time zone)', 'p.created_at
  from'],
  array['requested_at timestamp with time zone, revision integer, reopened_at timestamp with time zone)',
        'p.created_at, p.revision, p.reopened_at
  from']);

select pg_temp.recreate_function(
  'public.logistics_loads(public.load_status[], public.brokered_quote_status[], text, uuid, boolean, text, text, date, date, uuid, integer, integer)',
  array['rejection_reason text, total_count bigint)', 'p.rejection_reason,
         count(*) over ()'],
  array['rejection_reason text, revision integer, reopened_at timestamp with time zone, total_count bigint)',
        'p.rejection_reason, p.revision, p.reopened_at,
         count(*) over ()']);

-- The history, newest first: the principal, the admins and the employees who
-- read loads. It carries prices of both sides, so it is never the client's nor
-- a carrier's.
create function public.logistics_load_changes(p_load_id uuid)
returns table (
  id uuid,
  changed_at timestamptz,
  changed_by_name text,
  changes jsonb,
  price_withdrawn boolean,
  quote_status_before public.brokered_quote_status,
  client_price_before_cents bigint,
  carrier_price_before_cents bigint,
  offers_closed integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not coalesce(
    public.is_admin() or public.is_logistics() or public.has_logistics_permission('loads.view'), false
  ) then
    raise exception 'only Logística reads the changes of a load' using errcode = '42501';
  end if;
  return query
  select c.id, c.changed_at, p.full_name, c.changes, c.price_withdrawn, c.quote_status_before,
         c.client_price_before_cents, c.carrier_price_before_cents, c.offers_closed
  from public.load_changes c
  join public.loads l on l.id = c.load_id and l.brokered and l.archived_at is null
  left join public.profiles p on p.id = c.changed_by
  where c.load_id = p_load_id
  order by c.revision desc
  limit 100;
end;
$$;

comment on function public.logistics_load_changes(uuid) is
  'N10: what the client changed in a brokered load after sending it. Logística (loads.view) and the admins.';

revoke all on function public.logistics_load_changes(uuid) from public, anon;
grant execute on function public.logistics_load_changes(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. The notice of Logística opens with loads.view (L13)
-- ---------------------------------------------------------------------------
select pg_temp.patch_function(
  'public.logistics_notice_perm(public.notification_type)',
  'when ''brokered_quote_rejected'' then ''loads.view''',
  'when ''brokered_quote_rejected'' then ''loads.view''
    when ''brokered_load_changed'' then ''loads.view''', 1);
