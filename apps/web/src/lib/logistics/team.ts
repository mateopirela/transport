import 'server-only';

import { toCents } from '@transport/shared';

import type { Supabase } from '../viewer';

/** One employee of the team as the principal reads it (logistics_team). */
export interface TeamMember {
  userId: string;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  active: boolean;
  rateChangeLimitCents: number;
  minMarginCents: number | null;
  permissions: string[];
  createdAt: string;
  deactivatedAt: string | null;
}

/** The whole team, active first (an RPC of the principal: profiles and auth are not readable otherwise). */
export async function listTeam(supabase: Supabase): Promise<TeamMember[]> {
  const { data, error } = await supabase.rpc('logistics_team');
  if (error) throw new Error(`logistics_team failed: ${error.message}`);
  return data.map((row) => ({
    userId: row.user_id,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    active: row.active,
    rateChangeLimitCents: toCents(row.rate_change_limit_cents),
    minMarginCents: row.min_margin_cents === null ? null : toCents(row.min_margin_cents),
    permissions: row.permissions,
    createdAt: row.created_at,
    deactivatedAt: row.deactivated_at,
  }));
}

export interface PendingEmployeeInvitation {
  id: string;
  inviteeName: string | null;
  expiresAt: string;
}

/** The links of employees nobody has used yet (never the token: the database keeps its hash). */
export async function listPendingInvitations(
  supabase: Supabase,
): Promise<PendingEmployeeInvitation[]> {
  const { data, error } = await supabase
    .from('invitations')
    .select('id, invitee_name, expires_at')
    .eq('kind', 'logistics_employee')
    .is('accepted_at', null)
    .is('revoked_at', null)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false });
  if (error) throw new Error(`invitations failed: ${error.message}`);
  return data.map((row) => ({
    id: row.id,
    inviteeName: row.invitee_name,
    expiresAt: row.expires_at,
  }));
}
