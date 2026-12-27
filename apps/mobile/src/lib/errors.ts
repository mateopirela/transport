import { isAccountLockedError, isRfcTakenError, type MobileErrorKey } from '@transport/shared';

/** The fields we read from Supabase Auth and PostgREST errors. */
export interface ErrorLike {
  name?: string;
  code?: string;
  message?: string;
  /** PostgREST's `details`: the DETAIL of an error an RPC raised. */
  details?: string;
  status?: number;
}

const AUTH_CODES: Record<string, MobileErrorKey> = {
  invalid_credentials: 'invalidCredentials',
  email_not_confirmed: 'emailNotConfirmed',
  user_already_exists: 'userAlreadyExists',
  email_exists: 'userAlreadyExists',
  weak_password: 'weakPassword',
  over_request_rate_limit: 'rateLimited',
  over_email_send_rate_limit: 'rateLimited',
  // Codes of the Cognito access layer (AWS7, packages/shared/src/auth/cognito.ts).
  mfa_required: 'mfaRequired',
  password_reset_required: 'passwordResetRequired',
  // AWS12: a wrong or expired code of the sign-up email (Cognito).
  otp_expired: 'signUpCodeInvalid',
};

/** JSON error codes of the Edge Function redeem-invitation (G2). */
const EDGE_FUNCTION_CODES: Record<string, MobileErrorKey> = {
  invalid_invitation: 'invitationInvalid',
  phone_taken: 'phoneTaken',
  redeem_in_progress: 'redeemInProgress',
  password_rejected: 'passwordRejected',
  rate_limited: 'rateLimited',
  password_not_saved: 'passwordNotSaved',
  sessions_not_revoked: 'sessionsNotRevoked',
  invalid_body: 'unknown',
  not_configured: 'unknown',
  upstream_error: 'unknown',
};

function asErrorLike(error: unknown): ErrorLike {
  if (typeof error !== 'object' || error === null) return {};
  const e = error as Record<string, unknown>;
  return {
    name: typeof e.name === 'string' ? e.name : undefined,
    code: typeof e.code === 'string' ? e.code : undefined,
    message: typeof e.message === 'string' ? e.message : undefined,
    details: typeof e.details === 'string' ? e.details : undefined,
    status: typeof e.status === 'number' ? e.status : undefined,
  };
}

/**
 * Maps an error from Supabase (Auth, PostgREST, our RPCs or the Edge
 * Function) to a key of `mobileErrorCopy`. Raw server messages are never
 * shown to the user.
 */
export function toErrorKey(error: unknown): MobileErrorKey {
  const { name, code, message = '', details, status } = asErrorLike(error);
  const text = message.toLowerCase();

  if (name === 'EdgeFunctionError') {
    if (code && code in EDGE_FUNCTION_CODES) return EDGE_FUNCTION_CODES[code] ?? 'unknown';
    return status === null || status === undefined ? 'network' : 'unknown';
  }
  // R5 (D46): the lock hook answers `invalid_credentials` with its own message.
  if (isAccountLockedError({ code, message })) return 'accountLocked';
  if (code && code in AUTH_CODES) return AUTH_CODES[code] ?? 'unknown';
  // HTTP 429, or the rate limit of our RPCs (SQLSTATE PT429, F12).
  if (status === 429 || code === 'PT429') return 'rateLimited';
  if (
    name === 'AuthRetryableFetchError' ||
    text.includes('network request failed') ||
    text.includes('failed to fetch')
  ) {
    return 'network';
  }

  // Errors raised by the RPCs (see supabase/migrations).
  if (text.includes('invalid or expired invitation')) return 'invitationInvalid';
  if (text.includes('only coordinator accounts can accept')) return 'invitationWrongAccount';
  if (text.includes('email not confirmed')) return 'emailNotConfirmedForInvitation';
  if (text.includes('phone not confirmed')) return 'phoneNotConfirmed';
  if (text.includes('already belongs to a company')) return 'alreadyInCompany';
  if (text.includes('invalid phone') || text.includes('phone is required')) return 'phoneInvalid';
  if (isRfcTakenError({ code, message, details })) return 'rfcTaken';
  if (text.includes('fiscal') || text.includes('legalrepresentativename') || code === '23514') {
    return 'missingFiscalData';
  }

  return 'unknown';
}

/** Invitation errors after which the stored token is useless and must be dropped. */
export function isFinalInvitationError(key: MobileErrorKey): boolean {
  return (
    key === 'invitationInvalid' || key === 'invitationWrongAccount' || key === 'alreadyInCompany'
  );
}
