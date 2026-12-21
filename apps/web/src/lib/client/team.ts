import type { SupabaseClient } from "@supabase/supabase-js";

export const TEAM_ACTIVITY_PAGE_SIZE = 20;
export const TEAM_MEMBERS_PAGE_SIZE = 50;
export const TEAM_INVITATIONS_PAGE_SIZE = 50;

const MAX_PAGE_SIZE = 100;

export type ClientMemberStatus = "active" | "deactivated";
export type ClientMemberRole = "primary_admin" | "admin" | "employee";

export interface ClientTeamMember {
  id: string;
  companyId: string;
  userId: string;
  email: string | null;
  fullName: string | null;
  role: ClientMemberRole;
  status: ClientMemberStatus;
  permissions: string[];
  createdAt: string;
  deactivatedAt: string | null;
}

export interface ClientPendingInvitation {
  id: string;
  companyId: string;
  email: string;
  permissions: string[];
  invitedBy: string | null;
  createdAt: string;
  expiresAt: string;
}

export interface ClientActivityEntry {
  id: string;
  companyId: string;
  actorUserId: string | null;
  actorName: string | null;
  eventType: string;
  entityType: string | null;
  entityId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

export interface PageParams {
  page?: number;
  pageSize?: number;
}

interface MemberRow {
  id: string;
  company_id: string;
  user_id: string;
  email: string | null;
  full_name: string | null;
  role: ClientMemberRole;
  status: ClientMemberStatus;
  permissions: string[] | null;
  created_at: string;
  deactivated_at: string | null;
}

interface InvitationRow {
  id: string;
  company_id: string;
  email: string;
  permissions: string[] | null;
  invited_by: string | null;
  created_at: string;
  expires_at: string;
}

interface ActivityRow {
  id: string;
  company_id: string;
  actor_user_id: string | null;
  actor_name: string | null;
  event_type: string;
  entity_type: string | null;
  entity_id: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

const MEMBER_COLUMNS =
  "id, company_id, user_id, email, full_name, role, status, permissions, created_at, deactivated_at";
const INVITATION_COLUMNS =
  "id, company_id, email, permissions, invited_by, created_at, expires_at";
const ACTIVITY_COLUMNS =
  "id, company_id, actor_user_id, actor_name, event_type, entity_type, entity_id, metadata, created_at";

export function normalizePageParams(
  params: PageParams | undefined,
  defaultPageSize: number,
): { page: number; pageSize: number; from: number; to: number } {
  const rawPage = Number(params?.page);
  const rawSize = Number(params?.pageSize);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const pageSize =
    Number.isFinite(rawSize) && rawSize >= 1
      ? Math.min(Math.floor(rawSize), MAX_PAGE_SIZE)
      : defaultPageSize;
  const from = (page - 1) * pageSize;
  return { page, pageSize, from, to: from + pageSize - 1 };
}

function toMember(row: MemberRow): ClientTeamMember {
  return {
    id: row.id,
    companyId: row.company_id,
    userId: row.user_id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    status: row.status,
    permissions: row.permissions ?? [],
    createdAt: row.created_at,
    deactivatedAt: row.deactivated_at,
  };
}

function toInvitation(row: InvitationRow): ClientPendingInvitation {
  return {
    id: row.id,
    companyId: row.company_id,
    email: row.email,
    permissions: row.permissions ?? [],
    invitedBy: row.invited_by,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

function toActivity(row: ActivityRow): ClientActivityEntry {
  return {
    id: row.id,
    companyId: row.company_id,
    actorUserId: row.actor_user_id,
    actorName: row.actor_name,
    eventType: row.event_type,
    entityType: row.entity_type,
    entityId: row.entity_id,
    metadata: row.metadata ?? {},
    createdAt: row.created_at,
  };
}

function buildPage<T>(
  items: T[],
  total: number | null,
  page: number,
  pageSize: number,
): Page<T> {
  const safeTotal = total ?? items.length;
  return {
    items,
    total: safeTotal,
    page,
    pageSize,
    hasMore: page * pageSize < safeTotal,
  };
}

/** Members of the company (active first, then deactivated), paginated. */
export async function listClientMembers(
  supabase: SupabaseClient,
  companyId: string,
  params?: PageParams,
): Promise<Page<ClientTeamMember>> {
  const { page, pageSize, from, to } = normalizePageParams(
    params,
    TEAM_MEMBERS_PAGE_SIZE,
  );
  const { data, error, count } = await supabase
    .from("client_members")
    .select(MEMBER_COLUMNS, { count: "exact" })
    .eq("company_id", companyId)
    .order("status", { ascending: true })
    .order("created_at", { ascending: true })
    .range(from, to);
  if (error) throw new Error(`listClientMembers: ${error.message}`);
  const rows = (data ?? []) as unknown as MemberRow[];
  return buildPage(rows.map(toMember), count, page, pageSize);
}

/** A single member of the company, or null when it does not exist or is not visible. */
export async function getClientMember(
  supabase: SupabaseClient,
  companyId: string,
  memberId: string,
): Promise<ClientTeamMember | null> {
  const { data, error } = await supabase
    .from("client_members")
    .select(MEMBER_COLUMNS)
    .eq("company_id", companyId)
    .eq("id", memberId)
    .maybeSingle();
  if (error) throw new Error(`getClientMember: ${error.message}`);
  if (!data) return null;
  return toMember(data as unknown as MemberRow);
}

/** Invitations that are neither redeemed, revoked nor expired. */
export async function listPendingInvitations(
  supabase: SupabaseClient,
  companyId: string,
  params?: PageParams,
): Promise<Page<ClientPendingInvitation>> {
  const { page, pageSize, from, to } = normalizePageParams(
    params,
    TEAM_INVITATIONS_PAGE_SIZE,
  );
  const { data, error, count } = await supabase
    .from("client_invitations")
    .select(INVITATION_COLUMNS, { count: "exact" })
    .eq("company_id", companyId)
    .is("redeemed_at", null)
    .is("revoked_at", null)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false })
    .range(from, to);
  if (error) throw new Error(`listPendingInvitations: ${error.message}`);
  const rows = (data ?? []) as unknown as InvitationRow[];
  return buildPage(rows.map(toInvitation), count, page, pageSize);
}

export interface ActivityFilters extends PageParams {
  actorUserId?: string;
  eventType?: string;
}

/** Company activity history, newest first, paginated. */
export async function listClientActivity(
  supabase: SupabaseClient,
  companyId: string,
  filters?: ActivityFilters,
): Promise<Page<ClientActivityEntry>> {
  const { page, pageSize, from, to } = normalizePageParams(
    filters,
    TEAM_ACTIVITY_PAGE_SIZE,
  );
  let query = supabase
    .from("client_activity")
    .select(ACTIVITY_COLUMNS, { count: "exact" })
    .eq("company_id", companyId);
  if (filters?.actorUserId) query = query.eq("actor_user_id", filters.actorUserId);
  if (filters?.eventType) query = query.eq("event_type", filters.eventType);
  const { data, error, count } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(from, to);
  if (error) throw new Error(`listClientActivity: ${error.message}`);
  const rows = (data ?? []) as unknown as ActivityRow[];
  return buildPage(rows.map(toActivity), count, page, pageSize);
}