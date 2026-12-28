import 'server-only';

import { isClientTeamEvent, type ClientTeamEvent } from '@transport/shared';

import { ACTIVITY_PAGE_SIZE, parseCursor, type ActivityCursor } from '../logistics/activity-cursor';
import type { Supabase } from '../viewer';

/** One person of the client's team (client_team). */
export interface ClientMember {
  userId: string;
  fullName: string | null;
  email: string | null;
  principal: boolean;
  active: boolean;
  permissions: string[];
  createdAt: string;
  deactivatedAt: string | null;
}

/** The whole team, the main administrator first and the active before the rest. */
export async function listClientTeam(supabase: Supabase): Promise<ClientMember[]> {
  const { data, error } = await supabase.rpc('client_team');
  if (error) throw new Error(`client_team failed: ${error.message}`);
  return data.map((row) => ({
    userId: row.user_id,
    fullName: row.full_name,
    email: row.email,
    principal: row.is_principal,
    active: row.active,
    permissions: row.permissions,
    createdAt: row.created_at,
    deactivatedAt: row.deactivated_at,
  }));
}

export interface PendingClientInvitation {
  id: string;
  inviteeName: string | null;
  expiresAt: string;
  permissions: string[];
  /** Sent by Logística to recover the administration (N9): the client cannot revoke it. */
  fromPlatform: boolean;
}

/** The links nobody has used yet (never the token: the database keeps its hash). */
export async function listClientInvitations(
  supabase: Supabase,
  companyId: string,
): Promise<PendingClientInvitation[]> {
  const { data, error } = await supabase
    .from('invitations')
    .select('id, invitee_name, expires_at, client_permissions, from_platform')
    .eq('kind', 'client_employee')
    .eq('company_id', companyId)
    .is('accepted_at', null)
    .is('revoked_at', null)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false });
  if (error) throw new Error(`invitations failed: ${error.message}`);
  return data.map((row) => ({
    id: row.id,
    inviteeName: row.invitee_name,
    expiresAt: row.expires_at,
    permissions: row.client_permissions ?? [],
    fromPlatform: row.from_platform,
  }));
}

export interface ClientTeamEntry {
  id: string;
  at: string;
  event: ClientTeamEvent;
  actor: string | null;
  /** The person, or the route of the load. */
  subject: string | null;
  loadId: string | null;
  before: string[] | null;
  after: string[] | null;
  /** Why the platform changed the main administrator (N9). */
  reason: string | null;
}

/** A page of the history (client_team_history), newest first. */
export async function loadClientTeamHistory(
  supabase: Supabase,
  before: string | undefined,
): Promise<{ entries: ClientTeamEntry[]; next: ActivityCursor | null }> {
  const cursor = parseCursor(before);
  const { data, error } = await supabase.rpc('client_team_history', {
    p_limit: ACTIVITY_PAGE_SIZE + 1,
    ...(cursor ? { p_before_at: cursor.at, p_before_id: cursor.id } : {}),
  });
  if (error) throw new Error(`client_team_history failed: ${error.message}`);
  const rows = data.slice(0, ACTIVITY_PAGE_SIZE);
  const last = rows.at(-1);
  return {
    entries: rows.flatMap((row) =>
      isClientTeamEvent(row.event)
        ? [
            {
              id: row.id,
              at: row.occurred_at,
              event: row.event,
              actor: row.actor_name,
              subject: row.subject_name ?? row.load_route,
              loadId: row.load_id,
              before: row.permissions_before,
              after: row.permissions_after,
              reason: row.reason,
            },
          ]
        : [],
    ),
    next: data.length > ACTIVITY_PAGE_SIZE && last ? { at: last.occurred_at, id: last.id } : null,
  };
}
