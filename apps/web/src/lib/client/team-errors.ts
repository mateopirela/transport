import { clientTeamCopy } from '@transport/shared';

export type ClientTeamErrorCode =
  | 'not_authenticated'
  | 'permission_denied'
  | 'last_admin'
  | 'invitation_expired'
  | 'invitation_revoked'
  | 'invitation_used'
  | 'invitation_not_found'
  | 'invalid_email'
  | 'invalid_permissions'
  | 'member_not_found'
  | 'member_inactive'
  | 'already_member'
  | 'unknown';

type ErrorLike = {
  message?: unknown;
  code?: unknown;
  details?: unknown;
  hint?: unknown;
};

/**
 * Ordered list: the first matching token wins, so more specific tokens go first.
 * RPCs raise exceptions whose message contains one of these tokens.
 */
const TOKENS: ReadonlyArray<readonly [string, ClientTeamErrorCode]> = [
  ['not_authenticated', 'not_authenticated'],
  ['permission_denied', 'permission_denied'],
  ['forbidden', 'permission_denied'],
  ['last_admin', 'last_admin'],
  ['invitation_expired', 'invitation_expired'],
  ['invitation_revoked', 'invitation_revoked'],
  ['invitation_used', 'invitation_used'],
  ['invitation_already_redeemed', 'invitation_used'],
  ['invitation_not_found', 'invitation_not_found'],
  ['invalid_email', 'invalid_email'],
  ['invalid_permissions', 'invalid_permissions'],
  ['member_not_found', 'member_not_found'],
  ['member_inactive', 'member_inactive'],
  ['already_member', 'already_member'],
];

// Postgres SQLSTATE codes that map to a generic code when no token matches.
const SQLSTATES: Readonly<Record<string, ClientTeamErrorCode>> = {
  '42501': 'permission_denied',
  '23505': 'already_member',
};

function readText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Resolves an RPC error (Supabase/Postgres or Error) to a stable error code. */
export function clientTeamErrorCode(error: unknown): ClientTeamErrorCode {
  if (error === null || error === undefined) return 'unknown';

  const source: ErrorLike =
    typeof error === 'string'
      ? { message: error }
      : typeof error === 'object'
        ? (error as ErrorLike)
        : {};

  const haystack = [readText(source.message), readText(source.details), readText(source.hint)]
    .join(' ')
    .toLowerCase();

  for (const [token, code] of TOKENS) {
    if (haystack.includes(token)) return code;
  }

  const sqlstate = readText(source.code);
  const fromState = SQLSTATES[sqlstate];
  if (fromState) return fromState;

  return 'unknown';
}

const MESSAGES: Readonly<Record<ClientTeamErrorCode, string>> = {
  not_authenticated: clientTeamCopy.errors.not_authenticated,
  permission_denied: clientTeamCopy.errors.permission_denied,
  last_admin: clientTeamCopy.errors.last_admin,
  invitation_expired: clientTeamCopy.errors.invitation_expired,
  invitation_revoked: clientTeamCopy.errors.invitation_revoked,
  invitation_used: clientTeamCopy.errors.invitation_used,
  invitation_not_found: clientTeamCopy.errors.invitation_not_found,
  invalid_email: clientTeamCopy.errors.invalid_email,
  invalid_permissions: clientTeamCopy.errors.invalid_permissions,
  member_not_found: clientTeamCopy.errors.member_not_found,
  member_inactive: clientTeamCopy.errors.member_inactive,
  already_member: clientTeamCopy.errors.already_member,
  unknown: clientTeamCopy.errors.unknown,
};

/** Returns the Spanish UI text for an RPC error. */
export function clientTeamErrorMessage(error: unknown): string {
  return MESSAGES[clientTeamErrorCode(error)];
}