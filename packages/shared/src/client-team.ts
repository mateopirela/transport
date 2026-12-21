export const CLIENT_PERMISSIONS = [
  'publish_loads',
  'accept_quotes',
  'review_trips',
  'view_payments',
  'manage_team',
] as const;

export type ClientPermission = (typeof CLIENT_PERMISSIONS)[number];

export const CLIENT_MEMBER_STATUSES = ['active', 'deactivated'] as const;

export type ClientMemberStatus = (typeof CLIENT_MEMBER_STATUSES)[number];

export const CLIENT_PERMISSION_PRESET_IDS = ['full_access', 'read_only'] as const;

export type ClientPermissionPresetId = (typeof CLIENT_PERMISSION_PRESET_IDS)[number];

export const CLIENT_PERMISSION_PRESETS: Readonly<
  Record<ClientPermissionPresetId, readonly ClientPermission[]>
> = {
  full_access: CLIENT_PERMISSIONS,
  read_only: ['review_trips', 'view_payments'],
};

export interface ClientMemberAccess {
  status: ClientMemberStatus;
  permissions: readonly ClientPermission[];
}

export interface ClientTeamMember extends ClientMemberAccess {
  id: string;
}

export function isClientPermission(value: unknown): value is ClientPermission {
  return typeof value === 'string' && (CLIENT_PERMISSIONS as readonly string[]).includes(value);
}

/** Drops unknown values and duplicates, and returns permissions in catalog order. */
export function normalizeClientPermissions(values: readonly unknown[]): ClientPermission[] {
  const requested = new Set(values.filter(isClientPermission));
  return CLIENT_PERMISSIONS.filter((permission) => requested.has(permission));
}

export function getPresetPermissions(preset: ClientPermissionPresetId): ClientPermission[] {
  return [...CLIENT_PERMISSION_PRESETS[preset]];
}

/** Returns the preset matching exactly the given permissions, or null for a custom set. */
export function detectPermissionPreset(
  permissions: readonly ClientPermission[],
): ClientPermissionPresetId | null {
  const normalized = normalizeClientPermissions(permissions);
  for (const preset of CLIENT_PERMISSION_PRESET_IDS) {
    const presetPermissions = CLIENT_PERMISSION_PRESETS[preset];
    if (
      presetPermissions.length === normalized.length &&
      presetPermissions.every((permission, index) => permission === normalized[index])
    ) {
      return preset;
    }
  }
  return null;
}

/** A deactivated member never holds any permission. */
export function can(
  member: ClientMemberAccess | null | undefined,
  permission: ClientPermission,
): boolean {
  if (!member || member.status !== 'active') return false;
  return member.permissions.includes(permission);
}

// ---------------------------------------------------------------------------
// Invitations
// ---------------------------------------------------------------------------

export const CLIENT_INVITATION_TTL_DAYS = 7;

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MAX_EMAIL_LENGTH = 254;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

export type ClientInvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired';

export type ClientInvitationErrorCode =
  | 'email_required'
  | 'email_invalid'
  | 'permissions_required'
  | 'invitation_expired'
  | 'invitation_revoked'
  | 'invitation_already_used';

export type ClientTeamResult<T = object> =
  | ({ ok: true } & T)
  | { ok: false; error: ClientInvitationErrorCode };

export function normalizeInvitationEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function validateInvitationEmail(
  email: string,
): ClientTeamResult<{ email: string }> {
  const normalized = normalizeInvitationEmail(email);
  if (normalized.length === 0) return { ok: false, error: 'email_required' };
  if (normalized.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(normalized)) {
    return { ok: false, error: 'email_invalid' };
  }
  return { ok: true, email: normalized };
}

export function computeInvitationExpiry(
  now: Date,
  ttlDays: number = CLIENT_INVITATION_TTL_DAYS,
): Date {
  return new Date(now.getTime() + ttlDays * MS_PER_DAY);
}

/** An invitation is expired once `now` reaches its expiry instant. */
export function isInvitationExpired(expiresAt: Date | string, now: Date): boolean {
  const expiry = expiresAt instanceof Date ? expiresAt : new Date(expiresAt);
  if (Number.isNaN(expiry.getTime())) return true;
  return now.getTime() >= expiry.getTime();
}

export interface ClientInvitationState {
  expiresAt: Date | string;
  acceptedAt?: Date | string | null;
  revokedAt?: Date | string | null;
}

export function getInvitationStatus(
  invitation: ClientInvitationState,
  now: Date,
): ClientInvitationStatus {
  if (invitation.acceptedAt) return 'accepted';
  if (invitation.revokedAt) return 'revoked';
  if (isInvitationExpired(invitation.expiresAt, now)) return 'expired';
  return 'pending';
}

/** Checks that an existing invitation can still be redeemed. */
export function validateInvitationRedeemable(
  invitation: ClientInvitationState,
  now: Date,
): ClientTeamResult {
  const status = getInvitationStatus(invitation, now);
  switch (status) {
    case 'pending':
      return { ok: true };
    case 'accepted':
      return { ok: false, error: 'invitation_already_used' };
    case 'revoked':
      return { ok: false, error: 'invitation_revoked' };
    case 'expired':
      return { ok: false, error: 'invitation_expired' };
  }
}

export interface ClientInvitationInput {
  email: string;
  permissions: readonly unknown[];
}

export interface ValidatedClientInvitation {
  email: string;
  permissions: ClientPermission[];
  expiresAt: Date;
}

/** Validates a new employee invitation and computes its expiry. */
export function validateClientInvitation(
  input: ClientInvitationInput,
  now: Date,
): ClientTeamResult<{ invitation: ValidatedClientInvitation }> {
  const email = validateInvitationEmail(input.email);
  if (!email.ok) return email;

  const permissions = normalizeClientPermissions(input.permissions);
  if (permissions.length === 0) return { ok: false, error: 'permissions_required' };

  return {
    ok: true,
    invitation: {
      email: email.email,
      permissions,
      expiresAt: computeInvitationExpiry(now),
    },
  };
}

// ---------------------------------------------------------------------------
// At least one active administrator
// ---------------------------------------------------------------------------

export function isActiveAdmin(member: ClientMemberAccess): boolean {
  return can(member, 'manage_team');
}

export function countActiveAdmins(members: readonly ClientMemberAccess[]): number {
  return members.filter(isActiveAdmin).length;
}

/**
 * Whether the member can be deactivated. The last active administrator
 * cannot be deactivated.
 */
export function canDeactivateMember(
  members: readonly ClientTeamMember[],
  memberId: string,
): boolean {
  const target = members.find((member) => member.id === memberId);
  if (!target) return false;
  if (target.status !== 'active') return false;
  if (!isActiveAdmin(target)) return true;
  return countActiveAdmins(members) > 1;
}

/**
 * Whether the member's permissions can be replaced by `nextPermissions`.
 * Removing `manage_team` from the last active administrator is not allowed.
 */
export function canSetMemberPermissions(
  members: readonly ClientTeamMember[],
  memberId: string,
  nextPermissions: readonly ClientPermission[],
): boolean {
  const target = members.find((member) => member.id === memberId);
  if (!target) return false;
  if (!isActiveAdmin(target)) return true;
  if (nextPermissions.includes('manage_team')) return true;
  return countActiveAdmins(members) > 1;
}

/** Whether a deactivated member can be reactivated (always allowed if it exists and is inactive). */
export function canReactivateMember(
  members: readonly ClientTeamMember[],
  memberId: string,
): boolean {
  const target = members.find((member) => member.id === memberId);
  return !!target && target.status === 'deactivated';
}