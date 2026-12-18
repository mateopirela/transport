import { LOGISTICS_PERMISSION_KEYS } from "@transport/shared";

import { createClient } from "@/lib/supabase/server";

import { requireLogisticsOwner } from "./context";

type LogisticsPermissionKey = (typeof LOGISTICS_PERMISSION_KEYS)[number];

export type LogisticsTeamMember = {
  userId: string;
  fullName: string | null;
  email: string | null;
  permissions: LogisticsPermissionKey[];
};

type TeamRow = {
  user_id: string;
  full_name?: string | null;
  email?: string | null;
  permissions?: string[] | null;
};

const KNOWN_KEYS: ReadonlySet<string> = new Set<string>(
  LOGISTICS_PERMISSION_KEYS,
);

function toKnownKeys(raw: string[] | null | undefined): LogisticsPermissionKey[] {
  if (!raw) return [];
  const unique = new Set<LogisticsPermissionKey>();
  for (const key of raw) {
    if (KNOWN_KEYS.has(key)) unique.add(key as LogisticsPermissionKey);
  }
  return [...unique];
}

/**
 * Lists the logistics employees with their granted permissions.
 * Owner only: the guard runs first and the RPC enforces it again in the database.
 */
export async function listLogisticsTeam(): Promise<LogisticsTeamMember[]> {
  await requireLogisticsOwner();

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("list_logistics_team");

  if (error) {
    throw new Error(`Failed to load logistics team: ${error.message}`);
  }

  const rows = (data ?? []) as unknown as TeamRow[];

  return rows.map((row) => ({
    userId: row.user_id,
    fullName: row.full_name ?? null,
    email: row.email ?? null,
    permissions: toKnownKeys(row.permissions),
  }));
}

/**
 * Returns the permissions granted to a single team member, or null when the
 * user is not part of the team. Owner only.
 */
export async function getLogisticsMemberPermissions(
  userId: string,
): Promise<LogisticsPermissionKey[] | null> {
  const team = await listLogisticsTeam();
  const member = team.find((m) => m.userId === userId);
  return member ? member.permissions : null;
}