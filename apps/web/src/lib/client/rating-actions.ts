"use server";

import { revalidatePath } from "next/cache";

import { validateTripRating } from "@transport/shared";

import { createClient } from "@/lib/supabase/server";

import { requireClientPermission } from "./access";
import { mapClientTeamError } from "./team-errors";

export type RateTripState = {
  ok: boolean;
  message: string | null;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Rates the carrier once a trip is completed.
 *
 * The permission is checked here for a fast response, and again inside the
 * `rate_trip` RPC (completed trip, active member of the owning company,
 * a single rating per trip). The database is the source of truth.
 */
export async function rateTripAction(
  _prev: RateTripState,
  formData: FormData,
): Promise<RateTripState> {
  await requireClientPermission("review_trips");

  const tripId = String(formData.get("tripId") ?? "");
  if (!UUID_RE.test(tripId)) {
    return { ok: false, message: mapClientTeamError({ message: "trip_not_found" }) };
  }

  const rawStars = formData.get("stars");
  const rawComment = formData.get("comment");

  const validation = validateTripRating({
    stars: rawStars === null || rawStars === "" ? Number.NaN : Number(rawStars),
    comment: typeof rawComment === "string" ? rawComment : null,
  });

  if (!validation.ok) {
    return { ok: false, message: mapClientTeamError({ message: validation.error }) };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("rate_trip", {
    p_trip_id: tripId,
    p_stars: validation.value.stars,
    p_comment: validation.value.comment ?? null,
  });

  if (error) {
    return { ok: false, message: mapClientTeamError(error) };
  }

  revalidatePath(`/cliente/viajes/${tripId}`);
  revalidatePath("/cliente/viajes");

  return { ok: true, message: null };
}