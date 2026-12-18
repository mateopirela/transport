"use server";

import { revalidatePath } from "next/cache";

import { logisticsPermissionUpdateSchema } from "@transport/shared";

import { createClient } from "@/lib/supabase/server";

import { requireLogisticsOwner } from "./context";

export type SaveTeamPermissionsResult =
  | { ok: true }
  | {
      ok: false;
      error: "invalid" | "owner_immutable" | "forbidden" | "failed";
    };

/**
 * Saves the permission set of a logistics employee.
 *
 * Security layers:
 * 1. `requireLogisticsOwner()` redirects / 404s any caller who is not the owner.
 * 2. The Zod schema rejects unknown keys and the owner-only keys
 *    (finanzas, equipo), which can never be granted.
 * 3. Attempts to modify the owner's own permissions are rejected (the owner's
 *    permissions are derived, never stored).
 * 4. The `set_logistics_permissions` RPC re-checks ownership in the database
 *    and writes the audit_log row.
 *
 * Errors are returned as codes; the UI maps them to Spanish copy.
 */
export async function saveTeamPermissions(
  input: unknown,
): Promise<SaveTeamPermissionsResult> {
  const ctx = await requireLogisticsOwner();

  const parsed = logisticsPermissionUpdateSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "invalid" };
  }

  const { userId, permissions } = parsed.data;

  if (userId === ctx.userId) {
    return { ok: false, error: "owner_immutable" };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("set_logistics_permissions", {
    p_user_id: userId,
    p_keys: permissions,
  });

  if (error) {
    // 42501 = insufficient_privilege (raised by the RPC for non-owners).
    if (error.code === "42501") {
      return { ok: false, error: "forbidden" };
    }
    return { ok: false, error: "failed" };
  }

  revalidatePath("/logistica/equipo");
  revalidatePath("/logistica");

  return { ok: true };
}