import type { SupabaseClient } from "@supabase/supabase-js";

export type LogisticsStaffPermission = {
  tab: string;
  feature: string;
};

export type LogisticsStaffMember = {
  userId: string;
  fullName: string;
  role: string;
  isActive: boolean;
  permissions: LogisticsStaffPermission[];
};

type ProfileRow = {
  id: string;
  full_name: string | null;
  role: string;
  is_active: boolean | null;
};

type PermissionRow = {
  user_id: string;
  tab: string;
  feature: string;
};

const LOGISTICS_ROLES = ["logistics", "logistics_lead"] as const;

const PROFILE_COLUMNS = "id, full_name, role, is_active";

function toMember(
  profile: ProfileRow,
  permissions: LogisticsStaffPermission[],
): LogisticsStaffMember {
  return {
    userId: profile.id,
    fullName: profile.full_name ?? "",
    role: profile.role,
    isActive: profile.is_active !== false,
    permissions,
  };
}

function groupPermissions(
  rows: PermissionRow[],
): Map<string, LogisticsStaffPermission[]> {
  const byUser = new Map<string, LogisticsStaffPermission[]>();
  for (const row of rows) {
    const list = byUser.get(row.user_id) ?? [];
    list.push({ tab: row.tab, feature: row.feature });
    byUser.set(row.user_id, list);
  }
  return byUser;
}

/**
 * Lists every logistics employee (including the lead) with status and
 * effective permissions. Access is enforced by RLS: only the lead can read
 * other employees' permission rows.
 */
export async function listLogisticsStaff(
  client: SupabaseClient,
  options: { includeInactive?: boolean } = {},
): Promise<LogisticsStaffMember[]> {
  const { includeInactive = true } = options;

  let profilesQuery = client
    .from("profiles")
    .select(PROFILE_COLUMNS)
    .in("role", [...LOGISTICS_ROLES])
    .order("full_name", { ascending: true });

  if (!includeInactive) {
    profilesQuery = profilesQuery.eq("is_active", true);
  }

  const { data: profiles, error: profilesError } = await profilesQuery;
  if (profilesError) {
    throw new Error(`Failed to load logistics staff: ${profilesError.message}`);
  }

  const profileRows = (profiles ?? []) as ProfileRow[];
  if (profileRows.length === 0) {
    return [];
  }

  const { data: permissions, error: permissionsError } = await client
    .from("logistics_staff_permissions")
    .select("user_id, tab, feature")
    .in(
      "user_id",
      profileRows.map((profile) => profile.id),
    );
  if (permissionsError) {
    throw new Error(
      `Failed to load logistics permissions: ${permissionsError.message}`,
    );
  }

  const byUser = groupPermissions((permissions ?? []) as PermissionRow[]);

  return profileRows.map((profile) =>
    toMember(profile, byUser.get(profile.id) ?? []),
  );
}

/**
 * Loads a single logistics employee with permissions, or null if the user
 * does not exist or is not a logistics account.
 */
export async function getLogisticsStaffMember(
  client: SupabaseClient,
  userId: string,
): Promise<LogisticsStaffMember | null> {
  const { data: profile, error: profileError } = await client
    .from("profiles")
    .select(PROFILE_COLUMNS)
    .eq("id", userId)
    .in("role", [...LOGISTICS_ROLES])
    .maybeSingle();
  if (profileError) {
    throw new Error(`Failed to load logistics employee: ${profileError.message}`);
  }
  if (!profile) {
    return null;
  }

  const { data: permissions, error: permissionsError } = await client
    .from("logistics_staff_permissions")
    .select("user_id, tab, feature")
    .eq("user_id", userId);
  if (permissionsError) {
    throw new Error(
      `Failed to load logistics permissions: ${permissionsError.message}`,
    );
  }

  const rows = (permissions ?? []) as PermissionRow[];
  return toMember(
    profile as ProfileRow,
    rows.map((row) => ({ tab: row.tab, feature: row.feature })),
  );
}