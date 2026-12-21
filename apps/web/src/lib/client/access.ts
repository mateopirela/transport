import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";
import type { ClientPermission } from "@transport/shared";
import { createClient } from "@/lib/supabase/server";

export type ClientMemberRole = "admin" | "employee";
export type ClientMemberStatus = "active" | "deactivated";

export interface ClientAccess {
  userId: string;
  memberId: string;
  companyId: string;
  role: ClientMemberRole;
  status: ClientMemberStatus;
  permissions: ClientPermission[];
}

interface ClientMemberRow {
  id: string;
  company_id: string;
  user_id: string;
  role: ClientMemberRole;
  status: ClientMemberStatus;
  permissions: string[] | null;
}

const LOGIN_PATH = "/login";
const CLIENT_HOME_PATH = "/cliente";

/** Query param used by the client home to show the "missing permission" notice. */
export const MISSING_PERMISSION_PARAM = "sin_permiso";

/**
 * Loads the signed-in user's client membership (company, role, status and
 * permissions). Returns null when there is no session or the user is not a
 * member of a client company. Cached per request.
 */
export const getCurrentClientAccess = cache(
  async (): Promise<ClientAccess | null> => {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return null;

    // The table is created in the client_team migration; the cast keeps this
    // file independent from the generated types until `pnpm db:types` runs.
    const { data, error } = await (
      supabase as unknown as {
        from: (table: string) => {
          select: (columns: string) => {
            eq: (
              column: string,
              value: string,
            ) => {
              maybeSingle: () => Promise<{
                data: ClientMemberRow | null;
                error: unknown;
              }>;
            };
          };
        };
      }
    )
      .from("client_members")
      .select("id, company_id, user_id, role, status, permissions")
      .eq("user_id", user.id)
      .maybeSingle();

    if (error || !data) return null;

    return {
      userId: user.id,
      memberId: data.id,
      companyId: data.company_id,
      role: data.role,
      status: data.status,
      permissions: (data.permissions ?? []) as ClientPermission[],
    };
  },
);

/** Pure check over an already loaded access object. */
export function hasClientPermission(
  access: Pick<ClientAccess, "status" | "permissions"> | null,
  permission: ClientPermission,
): boolean {
  if (!access || access.status !== "active") return false;
  return access.permissions.includes(permission);
}

/**
 * Requires an active client member. Redirects to login when there is no
 * session or membership, and when the member has been deactivated.
 */
export async function requireClientMember(): Promise<ClientAccess> {
  const access = await getCurrentClientAccess();
  if (!access) redirect(LOGIN_PATH);
  if (access.status !== "active") {
    redirect(`${LOGIN_PATH}?error=cuenta-desactivada`);
  }
  return access;
}

/**
 * Requires an active client member holding `permission`. Use in server
 * components, route handlers and server actions. Redirects to the client home
 * with a notice when the permission is missing. The database re-checks the
 * permission in the RPCs, so this is a UX guard, not the only barrier.
 */
export async function requireClientPermission(
  permission: ClientPermission,
): Promise<ClientAccess> {
  const access = await requireClientMember();
  if (!hasClientPermission(access, permission)) {
    redirect(
      `${CLIENT_HOME_PATH}?${MISSING_PERMISSION_PARAM}=${encodeURIComponent(permission)}`,
    );
  }
  return access;
}

export type ClientPermissionCheck =
  | { ok: true; access: ClientAccess }
  | { ok: false; reason: "unauthenticated" | "deactivated" | "missing_permission" };

/**
 * Non-redirecting variant for server actions that must return a form error
 * instead of navigating away.
 */
export async function checkClientPermission(
  permission: ClientPermission,
): Promise<ClientPermissionCheck> {
  const access = await getCurrentClientAccess();
  if (!access) return { ok: false, reason: "unauthenticated" };
  if (access.status !== "active") return { ok: false, reason: "deactivated" };
  if (!hasClientPermission(access, permission)) {
    return { ok: false, reason: "missing_permission" };
  }
  return { ok: true, access };
}