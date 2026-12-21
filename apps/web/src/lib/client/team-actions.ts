'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';

import { CLIENT_PERMISSIONS, type ClientPermission } from '@transport/shared';

import { createClient } from '@/lib/supabase/server';

import { requireClientPermission } from './access';
import { mapTeamError } from './team-errors';

export type TeamActionResult<T = Record<string, never>> =
  | ({ ok: true } & T)
  | { ok: false; error: string };

export type InviteEmployeeResult = TeamActionResult<{
  link: string;
  expiresAt: string;
}>;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TEAM_PATHS = ['/cliente/equipo', '/cliente/equipo/actividad'];

function revalidateTeam(memberId?: string): void {
  for (const path of TEAM_PATHS) revalidatePath(path);
  if (memberId) revalidatePath(`/cliente/equipo/${memberId}`);
}

function normalizePermissions(input: readonly string[]): ClientPermission[] | null {
  const allowed = new Set<string>(CLIENT_PERMISSIONS as readonly string[]);
  const unique = Array.from(new Set(input));
  if (unique.some((permission) => !allowed.has(permission))) return null;
  return unique as ClientPermission[];
}

function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

async function resolveBaseUrl(): Promise<string> {
  const configured = process.env.NEXT_PUBLIC_APP_URL ?? process.env.NEXT_PUBLIC_SITE_URL;
  if (configured) return configured.replace(/\/+$/, '');

  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host');
  if (!host) return '';
  const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https');
  return `${proto}://${host}`;
}

export async function inviteClientEmployeeAction(input: {
  email: string;
  permissions: readonly string[];
}): Promise<InviteEmployeeResult> {
  await requireClientPermission('manage_team');

  const email = input.email.trim().toLowerCase();
  if (!EMAIL_PATTERN.test(email)) return { ok: false, error: mapTeamError({ message: 'invalid_email' }) };

  const permissions = normalizePermissions(input.permissions);
  if (!permissions) return { ok: false, error: mapTeamError({ message: 'invalid_permissions' }) };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('invite_client_employee', {
    p_email: email,
    p_permissions: permissions,
  });
  if (error) return { ok: false, error: mapTeamError(error) };

  const row = (Array.isArray(data) ? data[0] : data) as
    | { token?: string; expires_at?: string }
    | null
    | undefined;
  if (!row?.token || !row.expires_at) {
    return { ok: false, error: mapTeamError({ message: 'unknown' }) };
  }

  const base = await resolveBaseUrl();
  revalidateTeam();
  return {
    ok: true,
    link: `${base}/invitacion/${encodeURIComponent(row.token)}`,
    expiresAt: row.expires_at,
  };
}

export async function revokeClientInvitationAction(invitationId: string): Promise<TeamActionResult> {
  await requireClientPermission('manage_team');
  if (!isUuid(invitationId)) return { ok: false, error: mapTeamError({ message: 'not_found' }) };

  const supabase = await createClient();
  const { error } = await supabase.rpc('revoke_client_invitation', {
    p_invitation_id: invitationId,
  });
  if (error) return { ok: false, error: mapTeamError(error) };

  revalidateTeam();
  return { ok: true };
}

export async function setClientMemberPermissionsAction(
  memberId: string,
  permissions: readonly string[],
): Promise<TeamActionResult> {
  await requireClientPermission('manage_team');
  if (!isUuid(memberId)) return { ok: false, error: mapTeamError({ message: 'not_found' }) };

  const normalized = normalizePermissions(permissions);
  if (!normalized) return { ok: false, error: mapTeamError({ message: 'invalid_permissions' }) };

  const supabase = await createClient();
  const { error } = await supabase.rpc('set_client_member_permissions', {
    p_member_id: memberId,
    p_permissions: normalized,
  });
  if (error) return { ok: false, error: mapTeamError(error) };

  revalidateTeam(memberId);
  return { ok: true };
}

export async function deactivateClientMemberAction(memberId: string): Promise<TeamActionResult> {
  await requireClientPermission('manage_team');
  if (!isUuid(memberId)) return { ok: false, error: mapTeamError({ message: 'not_found' }) };

  const supabase = await createClient();
  const { error } = await supabase.rpc('deactivate_client_member', {
    p_member_id: memberId,
  });
  if (error) return { ok: false, error: mapTeamError(error) };

  revalidateTeam(memberId);
  return { ok: true };
}

export async function reactivateClientMemberAction(memberId: string): Promise<TeamActionResult> {
  await requireClientPermission('manage_team');
  if (!isUuid(memberId)) return { ok: false, error: mapTeamError({ message: 'not_found' }) };

  const supabase = await createClient();
  const { error } = await supabase.rpc('reactivate_client_member', {
    p_member_id: memberId,
  });
  if (error) return { ok: false, error: mapTeamError(error) };

  revalidateTeam(memberId);
  return { ok: true };
}