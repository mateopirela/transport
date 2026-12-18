-- Margin gate on offer acceptance.
--
-- Accepting an offer (or a negotiated counter-offer) is blocked when the
-- resulting margin is below the minimum configured in margin_settings, unless
-- the JP has approved a margin_override_requests row for that exact offer
-- amount. A JP accepts without needing approval. Every outcome is written to
-- the audit log.
--
-- The gate is enforced by a trigger on public.offers so it applies to the
-- existing accept / negotiate RPCs regardless of their signature, and no
-- client path can skip it. Transitions still happen only through RPCs.

-- ---------------------------------------------------------------------------
-- Helper: resolve the minimum margin (percent) that applies to a client
-- ---------------------------------------------------------------------------
create or replace function public.resolve_min_margin_pct(p_client_id uuid)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (
      select ms.min_margin_pct
      from public.margin_settings ms
      where ms.client_id = p_client_id
        and ms.is_active
      order by ms.updated_at desc
      limit 1
    ),
    (
      select ms.min_margin_pct
      from public.margin_settings ms
      where ms.client_id is null
        and ms.is_active
      order by ms.updated_at desc
      limit 1
    ),
    0
  );
$$;

revoke all on function public.resolve_min_margin_pct(uuid) from public, anon;
grant execute on function public.resolve_min_margin_pct(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Helper: compute the margin of an offer
-- margin = (client price - carrier cost) / client price, in percent, 2 decimals
-- ---------------------------------------------------------------------------
create or replace function public.compute_offer_margin(p_offer_id uuid)
returns table (
  revenue_cents bigint,
  cost_cents bigint,
  profit_cents bigint,
  margin_pct numeric,
  min_margin_pct numeric,
  requires_override boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_revenue bigint;
  v_cost bigint;
  v_client uuid;
  v_min numeric;
  v_margin numeric;
begin
  select l.budget_cents, o.amount_cents, l.shipper_id
    into v_revenue, v_cost, v_client
  from public.offers o
  join public.loads l on l.id = o.load_id
  where o.id = p_offer_id;

  if not found then
    raise exception 'offer_not_found' using errcode = 'P0002';
  end if;

  v_min := public.resolve_min_margin_pct(v_client);

  if coalesce(v_revenue, 0) <= 0 then
    -- No positive revenue: margin cannot be computed, treat as below minimum.
    v_margin := null;
  else
    v_margin := round(((v_revenue - v_cost)::numeric / v_revenue::numeric) * 100, 2);
  end if;

  return query select
    coalesce(v_revenue, 0)::bigint,
    coalesce(v_cost, 0)::bigint,
    (coalesce(v_revenue, 0) - coalesce(v_cost, 0))::bigint,
    v_margin,
    v_min,
    (v_margin is null or v_margin < v_min);
end;
$$;

revoke all on function public.compute_offer_margin(uuid) from public, anon;
grant execute on function public.compute_offer_margin(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Read-only RPC for the UI: margin of an offer and override status
-- ---------------------------------------------------------------------------
create or replace function public.get_offer_margin(p_offer_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_m record;
  v_override text;
begin
  if auth.uid() is null
     or not (public.is_logistics_lead() or public.has_logistics_permission('cargas')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_m from public.compute_offer_margin(p_offer_id);

  select r.status
    into v_override
  from public.margin_override_requests r
  join public.offers o on o.id = r.offer_id
  where r.offer_id = p_offer_id
    and r.offer_amount_cents = o.amount_cents
  order by r.created_at desc
  limit 1;

  return jsonb_build_object(
    'revenue_cents', v_m.revenue_cents,
    'cost_cents', v_m.cost_cents,
    'profit_cents', v_m.profit_cents,
    'margin_pct', v_m.margin_pct,
    'min_margin_pct', v_m.min_margin_pct,
    'requires_override', v_m.requires_override,
    'override_status', v_override,
    'is_lead', public.is_logistics_lead()
  );
end;
$$;

revoke all on function public.get_offer_margin(uuid) from public, anon;
grant execute on function public.get_offer_margin(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Gate: runs when an offer transitions to accepted
-- ---------------------------------------------------------------------------
create or replace function public.enforce_offer_margin_gate()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_m record;
  v_override_id uuid;
  v_is_lead boolean;
begin
  if NEW.status::text <> 'accepted'
     or (TG_OP = 'UPDATE' and OLD.status::text = 'accepted') then
    return NEW;
  end if;

  -- System paths (service role, jobs) have no auth.uid(); they are trusted.
  if v_actor is null then
    return NEW;
  end if;

  select * into v_m from public.compute_offer_margin(NEW.id);

  if not v_m.requires_override then
    insert into public.audit_log (actor_id, action, entity_type, entity_id, details)
    values (
      v_actor,
      'offer.accepted',
      'offer',
      NEW.id,
      jsonb_build_object(
        'margin_pct', v_m.margin_pct,
        'min_margin_pct', v_m.min_margin_pct,
        'profit_cents', v_m.profit_cents,
        'override_required', false
      )
    );
    return NEW;
  end if;

  v_is_lead := public.is_logistics_lead();

  if v_is_lead then
    insert into public.audit_log (actor_id, action, entity_type, entity_id, details)
    values (
      v_actor,
      'offer.accepted_below_margin_by_lead',
      'offer',
      NEW.id,
      jsonb_build_object(
        'margin_pct', v_m.margin_pct,
        'min_margin_pct', v_m.min_margin_pct,
        'profit_cents', v_m.profit_cents,
        'override_required', false
      )
    );
    return NEW;
  end if;

  -- Employee: requires an approved override for this exact offer amount.
  select r.id
    into v_override_id
  from public.margin_override_requests r
  where r.offer_id = NEW.id
    and r.status = 'approved'
    and r.offer_amount_cents = NEW.amount_cents
  order by r.resolved_at desc nulls last
  limit 1;

  if v_override_id is null then
    insert into public.audit_log (actor_id, action, entity_type, entity_id, details)
    values (
      v_actor,
      'offer.accept_blocked_margin',
      'offer',
      NEW.id,
      jsonb_build_object(
        'margin_pct', v_m.margin_pct,
        'min_margin_pct', v_m.min_margin_pct,
        'profit_cents', v_m.profit_cents
      )
    );
    raise exception 'margin_override_required'
      using errcode = 'P0001',
            detail = format(
              'margin %s%% is below the minimum %s%%',
              coalesce(v_m.margin_pct::text, 'n/a'),
              v_m.min_margin_pct
            ),
            hint = 'Request an override from the logistics lead (request_margin_override).';
  end if;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, details)
  values (
    v_actor,
    'offer.accepted_with_override',
    'offer',
    NEW.id,
    jsonb_build_object(
      'margin_pct', v_m.margin_pct,
      'min_margin_pct', v_m.min_margin_pct,
      'profit_cents', v_m.profit_cents,
      'override_request_id', v_override_id
    )
  );

  return NEW;
end;
$$;

revoke all on function public.enforce_offer_margin_gate() from public, anon, authenticated;

drop trigger if exists offers_margin_gate on public.offers;
create trigger offers_margin_gate
  before update of status on public.offers
  for each row
  execute function public.enforce_offer_margin_gate();

drop trigger if exists offers_margin_gate_insert on public.offers;
create trigger offers_margin_gate_insert
  before insert on public.offers
  for each row
  when (NEW.status::text = 'accepted')
  execute function public.enforce_offer_margin_gate();

comment on function public.enforce_offer_margin_gate() is
  'Blocks accepting an offer below the minimum margin unless the JP approved an override for that amount; the JP is exempt. Logs every outcome to audit_log.';