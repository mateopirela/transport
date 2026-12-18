"use server";

import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";

import { requireLogisticsPermission } from "./context";

/**
 * Loads (cargas) queries and actions for the Logística operations center.
 *
 * - Every function re-checks the `loads` permission on the server.
 * - State transitions go exclusively through RPCs (never direct UPDATEs).
 * - Margin / internal pricing (`load_pricing_internal`) is never read here;
 *   it is only exposed through the finance module behind the `finance` permission.
 */

// The new RPCs and views are regenerated into db.ts by `pnpm db:types`.
// This module talks to them through a deliberately narrow, loosely typed surface.
/* eslint-disable @typescript-eslint/no-explicit-any */
type LooseClient = {
  from: (table: string) => any;
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};
/* eslint-enable @typescript-eslint/no-explicit-any */

export type LoadStatusFilter =
  | "to_quote"
  | "awaiting_client"
  | "published"
  | "negotiating"
  | "contracted"
  | "cancelled";

const STATUS_GROUPS: Record<LoadStatusFilter, string[]> = {
  to_quote: ["pending_quote"],
  awaiting_client: ["quoted"],
  published: ["published"],
  negotiating: ["negotiating"],
  contracted: ["contracted", "assigned", "in_transit", "delivered"],
  cancelled: ["cancelled"],
};

export type LoadListFilters = {
  status?: LoadStatusFilter;
  clientId?: string;
  responsibleId?: string;
  origin?: string;
  destination?: string;
  /** ISO date (YYYY-MM-DD), inclusive. */
  dateFrom?: string;
  /** ISO date (YYYY-MM-DD), inclusive. */
  dateTo?: string;
  page?: number;
  pageSize?: number;
};

export type LogisticsLoadRow = {
  id: string;
  status: string;
  shipper_id: string | null;
  shipper_name: string | null;
  responsible_id: string | null;
  responsible_name: string | null;
  origin_city: string | null;
  destination_city: string | null;
  pickup_at: string | null;
  cancel_reason: string | null;
  created_at: string;
};

export type LogisticsLoadPage = {
  rows: LogisticsLoadRow[];
  total: number;
  page: number;
  pageSize: number;
};

export type LoadActionResult =
  | { ok: true }
  | { ok: false; code: string; message: string };

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function fail(code: string, message = code): LoadActionResult {
  return { ok: false, code, message };
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** Removes characters that have meaning in PostgREST filters / LIKE patterns. */
function sanitizeSearch(value: string): string {
  return value.replace(/[%_,()*\\]/g, " ").trim().slice(0, 80);
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

async function getClient(): Promise<LooseClient> {
  const supabase = await createClient();
  return supabase as unknown as LooseClient;
}

function revalidateLoad(loadId: string) {
  revalidatePath("/logistica");
  revalidatePath("/logistica/cargas");
  revalidatePath(`/logistica/cargas/${loadId}`);
}

async function callRpc(
  fn: string,
  args: Record<string, unknown>,
  loadId: string,
): Promise<LoadActionResult> {
  const supabase = await getClient();
  const { error } = await supabase.rpc(fn, args);
  if (error) {
    // RPCs raise exceptions with stable snake_case messages
    // (e.g. `cancel_reason_required`, `rate_limit_exceeded`); the UI maps them to copy.
    const code = /^[a-z0-9_]+$/.test(error.message) ? error.message : "rpc_error";
    return fail(code, error.message);
  }
  revalidateLoad(loadId);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export async function listLogisticsLoads(
  filters: LoadListFilters = {},
): Promise<LogisticsLoadPage> {
  await requireLogisticsPermission("loads");
  const supabase = await getClient();

  const pageSize = Math.min(
    Math.max(Math.trunc(filters.pageSize ?? DEFAULT_PAGE_SIZE), 1),
    MAX_PAGE_SIZE,
  );
  const page = Math.max(Math.trunc(filters.page ?? 1), 1);
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = supabase
    .from("logistics_loads_list")
    .select(
      "id, status, shipper_id, shipper_name, responsible_id, responsible_name, origin_city, destination_city, pickup_at, cancel_reason, created_at",
      { count: "exact" },
    );

  if (filters.status && STATUS_GROUPS[filters.status]) {
    query = query.in("status", STATUS_GROUPS[filters.status]);
  }
  if (isUuid(filters.clientId)) {
    query = query.eq("shipper_id", filters.clientId);
  }
  if (isUuid(filters.responsibleId)) {
    query = query.eq("responsible_id", filters.responsibleId);
  }
  if (filters.origin) {
    const term = sanitizeSearch(filters.origin);
    if (term) query = query.ilike("origin_city", `%${term}%`);
  }
  if (filters.destination) {
    const term = sanitizeSearch(filters.destination);
    if (term) query = query.ilike("destination_city", `%${term}%`);
  }
  if (filters.dateFrom && DATE_RE.test(filters.dateFrom)) {
    query = query.gte("pickup_at", `${filters.dateFrom}T00:00:00`);
  }
  if (filters.dateTo && DATE_RE.test(filters.dateTo)) {
    query = query.lte("pickup_at", `${filters.dateTo}T23:59:59.999`);
  }

  const { data, error, count } = (await query
    .order("created_at", { ascending: false })
    .range(from, to)) as {
    data: LogisticsLoadRow[] | null;
    error: { message: string } | null;
    count: number | null;
  };

  if (error) throw new Error(error.message);

  return {
    rows: data ?? [],
    total: count ?? 0,
    page,
    pageSize,
  };
}

export async function getLogisticsLoad(
  loadId: string,
): Promise<LogisticsLoadRow | null> {
  await requireLogisticsPermission("loads");
  if (!isUuid(loadId)) return null;
  const supabase = await getClient();

  const { data, error } = (await supabase
    .from("logistics_loads_list")
    .select(
      "id, status, shipper_id, shipper_name, responsible_id, responsible_name, origin_city, destination_city, pickup_at, cancel_reason, created_at",
    )
    .eq("id", loadId)
    .maybeSingle()) as {
    data: LogisticsLoadRow | null;
    error: { message: string } | null;
  };

  if (error) throw new Error(error.message);
  return data;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export type QuoteInput = {
  loadId: string;
  /** Price offered to the client, in integer centavos. */
  clientPriceCents: number;
  /** Rate offered to the carrier, in integer centavos. */
  carrierRateCents: number;
  note?: string;
};

function validateQuote(input: QuoteInput): LoadActionResult | null {
  if (!isUuid(input.loadId)) return fail("invalid_load");
  if (!isPositiveInteger(input.clientPriceCents)) return fail("invalid_client_price");
  if (!isPositiveInteger(input.carrierRateCents)) return fail("invalid_carrier_rate");
  return null;
}

/** Creates the first quote for a load. Rate/margin limits are enforced in the RPC. */
export async function quoteLoad(input: QuoteInput): Promise<LoadActionResult> {
  await requireLogisticsPermission("loads");
  const invalid = validateQuote(input);
  if (invalid) return invalid;

  return callRpc(
    "logistics_quote_load",
    {
      p_load_id: input.loadId,
      p_client_price_cents: input.clientPriceCents,
      p_carrier_rate_cents: input.carrierRateCents,
      p_note: input.note?.trim() || null,
    },
    input.loadId,
  );
}

/** Modifies an existing quote. Rate/margin limits are enforced in the RPC. */
export async function updateQuote(input: QuoteInput): Promise<LoadActionResult> {
  await requireLogisticsPermission("loads");
  const invalid = validateQuote(input);
  if (invalid) return invalid;

  return callRpc(
    "logistics_update_quote",
    {
      p_load_id: input.loadId,
      p_client_price_cents: input.clientPriceCents,
      p_carrier_rate_cents: input.carrierRateCents,
      p_note: input.note?.trim() || null,
    },
    input.loadId,
  );
}

export async function publishLoad(loadId: string): Promise<LoadActionResult> {
  await requireLogisticsPermission("loads");
  if (!isUuid(loadId)) return fail("invalid_load");
  return callRpc("logistics_publish_load", { p_load_id: loadId }, loadId);
}

export async function acceptOffer(
  loadId: string,
  offerId: string,
): Promise<LoadActionResult> {
  await requireLogisticsPermission("loads");
  if (!isUuid(loadId)) return fail("invalid_load");
  if (!isUuid(offerId)) return fail("invalid_offer");
  return callRpc(
    "logistics_accept_offer",
    { p_load_id: loadId, p_offer_id: offerId },
    loadId,
  );
}

export async function rejectOffer(
  loadId: string,
  offerId: string,
): Promise<LoadActionResult> {
  await requireLogisticsPermission("loads");
  if (!isUuid(loadId)) return fail("invalid_load");
  if (!isUuid(offerId)) return fail("invalid_offer");
  return callRpc(
    "logistics_reject_offer",
    { p_load_id: loadId, p_offer_id: offerId },
    loadId,
  );
}

export async function counterOffer(input: {
  loadId: string;
  offerId: string;
  /** Counter rate for the carrier, in integer centavos. */
  carrierRateCents: number;
  note?: string;
}): Promise<LoadActionResult> {
  await requireLogisticsPermission("loads");
  if (!isUuid(input.loadId)) return fail("invalid_load");
  if (!isUuid(input.offerId)) return fail("invalid_offer");
  if (!isPositiveInteger(input.carrierRateCents)) return fail("invalid_carrier_rate");

  return callRpc(
    "logistics_counter_offer",
    {
      p_load_id: input.loadId,
      p_offer_id: input.offerId,
      p_carrier_rate_cents: input.carrierRateCents,
      p_note: input.note?.trim() || null,
    },
    input.loadId,
  );
}

export async function assignLoadResponsible(
  loadId: string,
  responsibleId: string,
): Promise<LoadActionResult> {
  await requireLogisticsPermission("loads");
  if (!isUuid(loadId)) return fail("invalid_load");
  if (!isUuid(responsibleId)) return fail("invalid_responsible");
  return callRpc(
    "assign_load_responsible",
    { p_load_id: loadId, p_responsible_id: responsibleId },
    loadId,
  );
}

/** Cancels a load. A reason is mandatory and is logged in `logistics_action_log`. */
export async function cancelLoad(
  loadId: string,
  reason: string,
): Promise<LoadActionResult> {
  await requireLogisticsPermission("loads");
  if (!isUuid(loadId)) return fail("invalid_load");
  const trimmed = (reason ?? "").trim();
  if (trimmed.length < 3) return fail("cancel_reason_required");
  if (trimmed.length > 500) return fail("cancel_reason_too_long");

  return callRpc(
    "logistics_cancel_load",
    { p_load_id: loadId, p_reason: trimmed },
    loadId,
  );
}