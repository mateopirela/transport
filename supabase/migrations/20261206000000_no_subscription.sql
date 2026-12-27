-- T1 · No subscription (D24-E2; plan-ajustes.md §2, T1).
--   The subscription is gone for every profile: nothing is blocked and
--   nobody is offered a plan. The tables (platform_settings,
--   subscription_plans, company_subscriptions, billing_events), the plans,
--   the service RPCs and the three Stripe Edge Functions stay, inactive:
--   nothing is dropped and no row is deleted.
--
--   * assert_billing_allows never refuses, whatever the pilot flag and the
--     enforcement say. make_offer and set_vehicle_availability still call it.
--   * company_billing_state answers the same for every carrier company: the
--     free pilot, no notice, no checkout. Same signature, columns and callers
--     (a member of a carrier company for its own, an admin for any).
--   * The billing settings (billing.pilot_mode, billing.pilot_ends_at and
--     billing.enforcement) are left as they are: nothing reads them for a
--     decision any more, except the Stripe Edge Functions, which keep
--     answering `pilot_active` while the pilot flag is on (it is).

-- Same as H3 (20261102000000_billing.sql), except it never refuses.
create or replace function public.assert_billing_allows(p_company_id uuid)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  -- D24-E2: no subscription. Kept so its callers do not change.
  return;
end;
$$;

revoke all on function public.assert_billing_allows(uuid) from public, anon, authenticated, service_role;

-- Same as H3 (20261102000000_billing.sql), except the answer no longer
-- depends on the settings, the plans or the stored subscription: every
-- carrier company is in the free pilot, with no notice, no plan and no
-- checkout (D24-E2). The caller is checked as before.
create or replace function public.company_billing_state(p_company_id uuid default null)
returns table (
  company_id uuid,
  effective_status public.subscription_status,
  stored_status public.subscription_status,
  plan_code text,
  plan_name text,
  plan_amount_cents bigint,
  plan_interval text,
  pilot_mode boolean,
  pilot_ends_at timestamptz,
  enforcement text,
  notice text,
  checkout_available boolean,
  billing_configured boolean,
  has_customer boolean,
  current_period_end timestamptz,
  cancel_at_period_end boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_own uuid := public.auth_carrier_company_id();
  v_company uuid := coalesce(p_company_id, v_own);
begin
  if v_company is null
     or (v_company is distinct from v_own and not public.is_admin()) then
    raise exception 'company not found' using errcode = '42501';
  end if;
  if not exists (select 1 from public.companies c where c.id = v_company and c.type = 'carrier') then
    raise exception 'company not found' using errcode = '42501';
  end if;

  company_id := v_company;
  effective_status := 'pilot_free';
  stored_status := 'none';
  plan_code := null;
  plan_name := null;
  plan_amount_cents := null;
  plan_interval := null;
  pilot_mode := true;
  pilot_ends_at := null;
  enforcement := 'off';
  notice := 'none';
  checkout_available := false;
  billing_configured := false;
  has_customer := false;
  current_period_end := null;
  cancel_at_period_end := false;
  return next;
end;
$$;

revoke all on function public.company_billing_state(uuid) from public, anon;
grant execute on function public.company_billing_state(uuid) to authenticated;
