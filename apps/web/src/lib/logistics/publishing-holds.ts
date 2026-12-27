import 'server-only';

import { MAX_RATING_COMPANIES } from '@transport/shared';

import type { Supabase } from '../viewer';

/** One time Logística stopped publishing to a carrier (N7); in force while liftedAt is null. */
export interface PublishingHold {
  id: string;
  reason: string;
  createdAt: string;
  createdByName: string | null;
  liftReason: string | null;
  liftedAt: string | null;
  liftedByName: string | null;
}

/** The pauses of a carrier, newest first (logistics_carrier_holds). */
export async function listPublishingHolds(
  supabase: Supabase,
  companyId: string,
): Promise<PublishingHold[]> {
  const { data, error } = await supabase.rpc('logistics_carrier_holds', {
    p_company_id: companyId,
  });
  if (error) throw new Error(`logistics_carrier_holds failed: ${error.message}`);
  // The generated types say every column is there; a pause in force has no lift.
  return data.map((row) => ({
    id: row.id,
    reason: row.reason,
    createdAt: row.created_at,
    createdByName: row.created_by_name as string | null,
    liftReason: row.lift_reason as string | null,
    liftedAt: row.lifted_at as string | null,
    liftedByName: row.lifted_by_name as string | null,
  }));
}

/** Which of these carriers get no new loads now. An extra mark: a failed read leaves it out. */
export async function getHeldCarriers(
  supabase: Supabase,
  companyIds: readonly string[],
): Promise<Set<string>> {
  const ids = [...new Set(companyIds)].slice(0, MAX_RATING_COMPANIES);
  if (ids.length === 0) return new Set();
  const { data, error } = await supabase.rpc('logistics_held_carriers', { p_company_ids: ids });
  if (error) {
    console.error('logistics_held_carriers failed:', error.code);
    return new Set();
  }
  return new Set(data);
}
