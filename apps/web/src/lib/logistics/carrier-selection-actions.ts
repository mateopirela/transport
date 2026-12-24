"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { createClient } from "@/lib/supabase/server";

export type OfferLoadErrorCode =
  | "invalid_input"
  | "unauthenticated"
  | "forbidden"
  | "load_not_found"
  | "load_not_offerable"
  | "unknown";

export type OfferLoadResult =
  | { ok: true; offeredCount: number }
  | { ok: false; error: OfferLoadErrorCode };

const MAX_CARRIERS_PER_OFFER = 50;

const offerLoadSchema = z.object({
  loadId: z.string().uuid(),
  companyIds: z
    .array(z.string().uuid())
    .min(1)
    .max(MAX_CARRIERS_PER_OFFER)
    .transform((ids) => Array.from(new Set(ids))),
});

export type OfferLoadInput = z.input<typeof offerLoadSchema>;

type RpcError = { code?: string; message?: string };

function mapRpcError(error: RpcError): OfferLoadErrorCode {
  const message = (error.message ?? "").toLowerCase();

  if (error.code === "42501" || message.includes("forbidden")) {
    return "forbidden";
  }
  if (error.code === "P0002" || message.includes("not found")) {
    return "load_not_found";
  }
  if (
    error.code === "22023" ||
    error.code === "P0001" ||
    message.includes("not offerable") ||
    message.includes("invalid state")
  ) {
    return "load_not_offerable";
  }
  return "unknown";
}

export async function offerLoadToCarriersAction(
  input: OfferLoadInput,
): Promise<OfferLoadResult> {
  const parsed = offerLoadSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "invalid_input" };
  }

  const { loadId, companyIds } = parsed.data;

  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, error: "unauthenticated" };
  }

  const { data, error } = await supabase.rpc("offer_load_to_carriers", {
    p_load_id: loadId,
    p_company_ids: companyIds,
  });

  if (error) {
    return { ok: false, error: mapRpcError(error) };
  }

  revalidatePath(`/logistica/cargas/${loadId}`);
  revalidatePath("/logistica/cargas");

  return {
    ok: true,
    offeredCount: typeof data === "number" ? data : companyIds.length,
  };
}