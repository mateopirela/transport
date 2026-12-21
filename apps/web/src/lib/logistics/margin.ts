import 'server-only';

import { uuidField } from '@transport/shared';

import type { Supabase } from '../viewer';

// What the minimum margin and its approvals read (L5): RPCs of Logística, never
// the tables. The inbox and the figures are the principal's; an employee reads
// only the state of the requests of a load (no figures).

/** A request of approval, with the figures: the principal's inbox. */
export interface MarginApproval {
  id: string;
  offerId: string;
  loadId: string;
  status: 'pending' | 'approved' | 'rejected';
  originCity: string;
  destinationCity: string;
  shipperName: string;
  carrierName: string;
  amountCents: number;
  clientPriceCents: number;
  marginCents: number;
  minMarginCents: number;
  requestedBy: string;
  requesterName: string | null;
  createdAt: string;
  decidedAt: string | null;
  decisionNote: string | null;
}

/** The inbox of the principal: the requests waiting and the last answered ones. */
export async function listMarginApprovals(supabase: Supabase): Promise<MarginApproval[]> {
  const { data, error } = await supabase.rpc('logistics_margin_approvals_inbox');
  if (error) throw new Error(`Margin approvals query failed: ${error.message}`);
  return data.flatMap((row) =>
    row.status === 'pending' || row.status === 'approved' || row.status === 'rejected'
      ? [
          {
            id: row.approval_id,
            offerId: row.offer_id,
            loadId: row.load_id,
            status: row.status,
            originCity: row.origin_city,
            destinationCity: row.destination_city,
            shipperName: row.shipper_name,
            carrierName: row.carrier_name,
            amountCents: Number(row.amount_cents),
            clientPriceCents: Number(row.client_price_cents),
            marginCents: Number(row.margin_cents),
            minMarginCents: Number(row.min_margin_cents),
            requestedBy: row.requested_by,
            requesterName: row.requester_name,
            createdAt: row.created_at,
            decidedAt: row.decided_at,
            decisionNote: row.decision_note,
          },
        ]
      : [],
  );
}

/** The state of a request on one offer of a load. Figures only when the caller is the principal. */
export interface LoadMarginApproval {
  id: string;
  offerId: string;
  status: 'pending' | 'approved' | 'rejected';
  requesterName: string | null;
  note: string | null;
  marginCents: number | null;
  minMarginCents: number | null;
}

/** The requests of one load by offer: the latest per offer (the RPC sorts newest first). */
export async function getLoadMarginApprovals(
  supabase: Supabase,
  loadId: string,
): Promise<Map<string, LoadMarginApproval>> {
  const map = new Map<string, LoadMarginApproval>();
  if (!uuidField.safeParse(loadId).success) return map;
  const { data, error } = await supabase.rpc('logistics_load_margin_approvals', {
    p_load_id: loadId,
  });
  if (error || !data) return map;
  for (const row of data) {
    if (map.has(row.offer_id)) continue;
    if (row.status !== 'pending' && row.status !== 'approved' && row.status !== 'rejected') {
      continue;
    }
    map.set(row.offer_id, {
      id: row.approval_id,
      offerId: row.offer_id,
      status: row.status,
      requesterName: row.requester_name,
      note: row.decision_note,
      marginCents: row.margin_cents === null ? null : Number(row.margin_cents),
      minMarginCents: row.min_margin_cents === null ? null : Number(row.min_margin_cents),
    });
  }
  return map;
}

/** The global minimum margin in cents (the principal only; null for anyone else). */
export async function getMinMarginCents(supabase: Supabase): Promise<number | null> {
  const { data, error } = await supabase.rpc('logistics_min_margin');
  if (error || data === null) return null;
  return Number(data);
}
