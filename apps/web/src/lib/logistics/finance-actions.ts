'use server';

import { revalidatePath } from 'next/cache';

import { logisticsCopy } from '@transport/shared';

import { createClient } from '@/lib/supabase/server';

import { requireLogisticsFeature } from './context';

export type FinanceActionResult = { ok: true } | { ok: false; error: string };

const copy = logisticsCopy.finance.errors;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

function isNonNegativeCents(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function fail(error: string): FinanceActionResult {
  return { ok: false, error };
}

/**
 * Executes an RPC and maps database errors to a user-facing message.
 * Authorization is enforced twice: here (requireLogisticsFeature) and inside
 * the RPC itself (is_logistics_lead / has_logistics_permission).
 */
async function callRpc(
  name: 'authorize_payment' | 'set_margin_setting' | 'resolve_margin_override' | 'record_trip_costs',
  args: Record<string, unknown>,
): Promise<FinanceActionResult> {
  const supabase = await createClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase as any).rpc(name, args);
  if (error) {
    if (error.code === '42501') return fail(copy.forbidden);
    return fail(copy.generic);
  }
  return { ok: true };
}

async function guard(feature: string): Promise<FinanceActionResult | null> {
  try {
    // Redirects or throws when the user is inactive or lacks the feature.
    await requireLogisticsFeature(feature as Parameters<typeof requireLogisticsFeature>[0]);
    return null;
  } catch {
    return fail(copy.forbidden);
  }
}

/** Authorizes a payable for payment. Only the JP (lead) can do this. */
export async function authorizePaymentAction(payableId: string): Promise<FinanceActionResult> {
  const denied = await guard('finance.authorize_payments');
  if (denied) return denied;
  if (!isUuid(payableId)) return fail(copy.invalidInput);

  const result = await callRpc('authorize_payment', { p_payable_id: payableId });
  if (result.ok) {
    revalidatePath('/logistica/finanzas');
    revalidatePath('/logistica');
  }
  return result;
}

export type SetMinimumMarginInput = {
  /** Minimum margin in percent (0-100). */
  minMarginPct: number;
  customerId?: string | null;
  routeId?: string | null;
};

/** Sets the global minimum margin, or a per-customer / per-route override of it. */
export async function setMinimumMarginAction(
  input: SetMinimumMarginInput,
): Promise<FinanceActionResult> {
  const denied = await guard('finance.manage_margins');
  if (denied) return denied;

  const { minMarginPct, customerId = null, routeId = null } = input;
  if (
    typeof minMarginPct !== 'number' ||
    !Number.isFinite(minMarginPct) ||
    minMarginPct < 0 ||
    minMarginPct > 100
  ) {
    return fail(copy.invalidMargin);
  }
  if (customerId !== null && !isUuid(customerId)) return fail(copy.invalidInput);
  if (routeId !== null && !isUuid(routeId)) return fail(copy.invalidInput);

  // Round to two decimals to avoid floating point noise in the database.
  const rounded = Math.round(minMarginPct * 100) / 100;

  const result = await callRpc('set_margin_setting', {
    p_min_margin_pct: rounded,
    p_customer_id: customerId,
    p_route_id: routeId,
  });
  if (result.ok) revalidatePath('/logistica/finanzas');
  return result;
}

export type ResolveMarginOverrideInput = {
  requestId: string;
  approve: boolean;
  note?: string;
};

/** Approves or rejects a margin override request. Only the JP can do this. */
export async function resolveMarginOverrideAction(
  input: ResolveMarginOverrideInput,
): Promise<FinanceActionResult> {
  const denied = await guard('finance.manage_margins');
  if (denied) return denied;

  if (!isUuid(input.requestId) || typeof input.approve !== 'boolean') {
    return fail(copy.invalidInput);
  }
  const note = input.note?.trim() ?? '';
  if (note.length > 500) return fail(copy.noteTooLong);

  const result = await callRpc('resolve_margin_override', {
    p_request_id: input.requestId,
    p_approve: input.approve,
    p_note: note.length > 0 ? note : null,
  });
  if (result.ok) {
    revalidatePath('/logistica/finanzas');
    revalidatePath('/logistica/cargas');
    revalidatePath('/logistica');
  }
  return result;
}

export type RecordFinalCostsInput = {
  tripId: string;
  /** Amount paid to the carrier, in cents. */
  carrierCostCents: number;
  /** Additional costs (tolls, maneuvers, etc.), in cents. */
  extraCostsCents: number;
};

/** Records the final costs of a trip, a prerequisite for closing it. */
export async function recordFinalCostsAction(
  input: RecordFinalCostsInput,
): Promise<FinanceActionResult> {
  const denied = await guard('finance.record_costs');
  if (denied) return denied;

  if (!isUuid(input.tripId)) return fail(copy.invalidInput);
  if (!isNonNegativeCents(input.carrierCostCents) || !isNonNegativeCents(input.extraCostsCents)) {
    return fail(copy.invalidAmount);
  }

  const result = await callRpc('record_trip_costs', {
    p_trip_id: input.tripId,
    p_carrier_cost_cents: input.carrierCostCents,
    p_extra_costs_cents: input.extraCostsCents,
  });
  if (result.ok) {
    revalidatePath('/logistica/finanzas');
    revalidatePath(`/logistica/viajes/${input.tripId}`);
  }
  return result;
}