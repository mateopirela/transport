'use server';

import { revalidatePath } from 'next/cache';

import { logisticsCopy } from '@transport/shared';

import { requireLogisticsFeature } from '@/lib/logistics/context';
import { createClient } from '@/lib/supabase/server';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CloseTripResult =
  | { ok: true; missing: [] }
  | { ok: false; missing: string[]; error: string };

type CloseTripRpcPayload = {
  ok?: boolean;
  missing?: unknown;
};

function parseMissing(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

/**
 * Closes a delivered trip through the `close_trip` RPC. The database is the
 * source of truth: it validates status, evidence, documents and final costs
 * and returns the list of missing items when the trip cannot be closed.
 */
export async function closeTripAction(tripId: string): Promise<CloseTripResult> {
  if (typeof tripId !== 'string' || !UUID_RE.test(tripId)) {
    return { ok: false, missing: [], error: logisticsCopy.closure.errors.invalidTrip };
  }

  // Throws / redirects when the user is inactive or lacks the permission.
  await requireLogisticsFeature('trip_closure');

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('close_trip', { p_trip_id: tripId });

  if (error) {
    return { ok: false, missing: [], error: logisticsCopy.closure.errors.generic };
  }

  const payload = (data ?? {}) as CloseTripRpcPayload;
  const missing = parseMissing(payload.missing);

  if (payload.ok === true && missing.length === 0) {
    revalidatePath('/logistica');
    revalidatePath('/logistica/viajes');
    revalidatePath(`/logistica/viajes/${tripId}`);
    return { ok: true, missing: [] };
  }

  return {
    ok: false,
    missing,
    error: logisticsCopy.closure.errors.incomplete,
  };
}