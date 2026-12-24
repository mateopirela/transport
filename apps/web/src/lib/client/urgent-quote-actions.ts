"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { createClient } from "@/lib/supabase/server";

export type UrgentQuoteErrorCode =
  | "invalid_input"
  | "unauthenticated"
  | "forbidden"
  | "not_found"
  | "invalid_state"
  | "unknown";

export type RequestUrgentQuoteResult =
  | { ok: true }
  | { ok: false; error: UrgentQuoteErrorCode };

const requestUrgentQuoteSchema = z.object({
  loadId: z.string().uuid(),
});

type RpcError = { code?: string; message?: string };

/**
 * Maps a Postgres/PostgREST error raised by `request_urgent_quote` to a stable
 * error code. The UI resolves the code to Spanish copy (packages/shared/src/copy).
 */
function mapRpcError(error: RpcError): UrgentQuoteErrorCode {
  switch (error.code) {
    case "28000":
      return "unauthenticated";
    case "42501":
      return "forbidden";
    case "P0002":
      return "not_found";
    case "22023":
    case "P0001":
    case "23514":
      return "invalid_state";
    default:
      return "unknown";
  }
}

/**
 * Client action: requests an urgent quote for a load owned by the caller.
 * Ownership, state checks and idempotency are enforced by the RPC, so calling
 * this twice for the same load is a no-op the second time.
 */
export async function requestUrgentQuoteAction(
  input: { loadId: string },
): Promise<RequestUrgentQuoteResult> {
  const parsed = requestUrgentQuoteSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "invalid_input" };
  }

  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, error: "unauthenticated" };
  }

  const { error } = await supabase.rpc("request_urgent_quote", {
    load_id: parsed.data.loadId,
  });

  if (error) {
    return { ok: false, error: mapRpcError(error) };
  }

  revalidatePath(`/cliente/cargas/${parsed.data.loadId}`);
  revalidatePath("/cliente/cargas");
  return { ok: true };
}