import type { SupabaseClient } from "@supabase/supabase-js";

export type RecommendedCarrier = {
  companyId: string;
  companyName: string;
  score: number;
  distanceKm: number | null;
  truckTypes: string[];
  compatibleUnits: number;
};

export type RegisteredCarrier = {
  companyId: string;
  companyName: string;
  truckTypes: string[];
};

export type CarrierOfferStatus = string;

export type SentCarrierOffer = {
  carrierCompanyId: string;
  offeredAt: string;
  status: CarrierOfferStatus;
};

export type CarrierSelectionData = {
  recommended: RecommendedCarrier[];
  registered: RegisteredCarrier[];
  offers: SentCarrierOffer[];
};

type UnknownRow = Record<string, unknown>;

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asNumberOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

/**
 * Carriers recommended for a load, ranked by compatibility score.
 * Calls the `recommend_carriers_for_load` RPC (logistics roles only).
 */
export async function fetchRecommendedCarriers(
  supabase: SupabaseClient,
  loadId: string,
): Promise<RecommendedCarrier[]> {
  const { data, error } = await supabase.rpc("recommend_carriers_for_load", {
    p_load_id: loadId,
  });
  if (error) throw new Error(error.message);

  const rows = (Array.isArray(data) ? data : []) as UnknownRow[];
  return rows
    .map((row) => ({
      companyId: asString(row.carrier_company_id ?? row.company_id),
      companyName: asString(row.company_name),
      score: asNumberOrNull(row.score) ?? 0,
      distanceKm: asNumberOrNull(row.distance_km),
      truckTypes: uniqueSorted(asStringArray(row.truck_types)),
      compatibleUnits: asNumberOrNull(row.compatible_units) ?? 0,
    }))
    .filter((carrier) => carrier.companyId !== "")
    .sort((a, b) => b.score - a.score || a.companyName.localeCompare(b.companyName));
}

/**
 * All registered carriers with the truck types they operate.
 */
export async function fetchRegisteredCarriers(
  supabase: SupabaseClient,
): Promise<RegisteredCarrier[]> {
  const { data, error } = await supabase
    .from("companies")
    .select("id, name, trucks(id, truck_type)")
    .eq("company_type", "carrier")
    .order("name", { ascending: true });
  if (error) throw new Error(error.message);

  const rows = (Array.isArray(data) ? data : []) as unknown as UnknownRow[];
  return rows
    .map((row) => {
      const trucks = (Array.isArray(row.trucks) ? row.trucks : []) as UnknownRow[];
      return {
        companyId: asString(row.id),
        companyName: asString(row.name),
        truckTypes: uniqueSorted(
          trucks.map((truck) => asString(truck.truck_type)).filter((type) => type !== ""),
        ),
      };
    })
    .filter((carrier) => carrier.companyId !== "");
}

/**
 * Offers already sent by logistics for the load.
 */
export async function fetchSentOffers(
  supabase: SupabaseClient,
  loadId: string,
): Promise<SentCarrierOffer[]> {
  const { data, error } = await supabase
    .from("load_carrier_offers")
    .select("carrier_company_id, offered_at, status")
    .eq("load_id", loadId)
    .order("offered_at", { ascending: false });
  if (error) throw new Error(error.message);

  const rows = (Array.isArray(data) ? data : []) as UnknownRow[];
  return rows.map((row) => ({
    carrierCompanyId: asString(row.carrier_company_id),
    offeredAt: asString(row.offered_at),
    status: asString(row.status),
  }));
}

/**
 * Everything the "Transportistas" section of the logistics load detail needs.
 */
export async function loadCarrierSelectionData(
  supabase: SupabaseClient,
  loadId: string,
): Promise<CarrierSelectionData> {
  const [recommended, registered, offers] = await Promise.all([
    fetchRecommendedCarriers(supabase, loadId),
    fetchRegisteredCarriers(supabase),
    fetchSentOffers(supabase, loadId),
  ]);
  return { recommended, registered, offers };
}