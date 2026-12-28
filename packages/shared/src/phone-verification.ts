// The phone confirmed by SMS (D15-E4). Pure, so the web (W3) and the app (W4)
// ask for the same; Postgres says where the account stands
// (account_phone_status) and Supabase Auth sends and checks the code.
//
// The flow, with the caller's own session:
//   1. account_phone_status() -> phoneVerificationStep.
//   2. `capture`: the person types a phone and `profiles.phone` is updated
//      (also "Cambiar teléfono"). Then ask for the status again.
//   3. `confirm`: auth.updateUser({ phone }) with the phone of the status
//      sends the code; calling it again sends another one.
//   4. auth.verifyOtp({ phone, token, type: 'phone_change' }), and the status
//      again: a trigger copies the confirmation to the profile.
//
// An operator without an email signs in with their phone (D15-E1). When the
// phone they confirm is another one, the server changes that too (X7): on
// Supabase in the same transaction that confirms it (rename_phone_login), on
// Cognito in the next token (infra/src/lambda/auth/phone-login.ts).
import type { phoneVerificationCopy } from './copy/identity';
import type { UserRole } from './enums';
import { decodeJwtPayload, type CognitoClient } from './auth/cognito';
import { isE164Phone, isPhoneAuthEmail, normalizeMxPhone, phoneAuthEmail } from './phone';
import { isPlatformStaff } from './roles';

/** The key of the platform setting that turns it on (off by default). */
export const PHONE_VERIFICATION_SETTING = 'auth.phone_verification';

/** Digits of the code. */
export const PHONE_CODE_LENGTH = 6;

/** What account_phone_status answers about the caller. */
export interface AccountPhoneStatus {
  /** Whether the platform asks for the phone to be confirmed. */
  required: boolean;
  verified: boolean;
  /** Where the code goes (E.164); null when the account has no phone yet. */
  phone: string | null;
}

/** The row of account_phone_status (PostgREST sends a list), or null when it is not one. */
export function parseAccountPhoneStatus(data: unknown): AccountPhoneStatus | null {
  const row: unknown = Array.isArray(data) ? data[0] : data;
  if (typeof row !== 'object' || row === null) return null;
  const { required, verified, phone } = row as Record<string, unknown>;
  if (typeof required !== 'boolean' || typeof verified !== 'boolean') return null;
  return { required, verified, phone: typeof phone === 'string' && phone !== '' ? phone : null };
}

/** What the entry asks: nothing, a phone, or the code sent to it. */
export type PhoneVerificationStep = 'none' | 'capture' | 'confirm';

/**
 * What the account has to do about its phone before its panel. The platform's
 * staff (admin, Logística) is never held: the session already passed a second factor (D46), and only an
 * admin can turn the setting off if the SMS provider fails.
 */
export function phoneVerificationStep(
  status: AccountPhoneStatus,
  role: UserRole | null | undefined,
): PhoneVerificationStep {
  if (!status.required || status.verified || isPlatformStaff(role)) return 'none';
  return isE164Phone(status.phone) ? 'confirm' : 'capture';
}

export type PhoneVerificationError = keyof typeof phoneVerificationCopy.errors;

/** Our own codes (X7): the phone could not become how the operator signs in. */
export const PHONE_LOGIN_TAKEN = 'phone_login_taken';
export const PHONE_LOGIN_PENDING = 'phone_login_pending';

const ERROR_CODES: Record<string, PhoneVerificationError> = {
  otp_expired: 'code_rejected',
  phone_exists: 'phone_taken',
  [PHONE_LOGIN_TAKEN]: 'login_phone_taken',
  [PHONE_LOGIN_PENDING]: 'login_phone_pending',
  over_sms_send_rate_limit: 'rate_limited',
  over_request_rate_limit: 'rate_limited',
  sms_send_failed: 'not_sent',
  phone_provider_disabled: 'not_sent',
  hook_timeout: 'not_sent',
  hook_timeout_after_retry: 'not_sent',
};

/** What went wrong, from an error of Supabase Auth; its message is never shown. */
export function phoneVerificationError(
  error: { code?: string | null; status?: number | null } | null | undefined,
): PhoneVerificationError {
  const code = error?.code;
  if (code && Object.hasOwn(ERROR_CODES, code)) return ERROR_CODES[code] ?? 'generic';
  return error?.status === 429 ? 'rate_limited' : 'generic';
}

/** Whether an RPC refused because the caller's phone is not confirmed (accept_coordinator_invitation). */
export function isPhoneNotConfirmedError(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  return error?.code === '42501' && (error.message ?? '').includes('phone not confirmed');
}

/**
 * The error to show when verifyOtp failed on Supabase (X7). Auth answers the
 * same generic error when the database refused the change, so Postgres is
 * asked whether another account signs in with that phone (phone_login_taken).
 */
export async function explainPhoneVerificationError<
  E extends { code?: string | null; status?: number | null },
>(
  error: E,
  loginTaken: () => PromiseLike<{ data: boolean | null }>,
): Promise<E | { code: typeof PHONE_LOGIN_TAKEN }> {
  if (phoneVerificationError(error) !== 'generic') return error;
  try {
    return (await loginTaken()).data === true ? { code: PHONE_LOGIN_TAKEN } : error;
  } catch {
    return error;
  }
}

/** Claim of the access token when another account already has the new sign-in (X7). */
export const PHONE_LOGIN_CLAIM = 'app_phone_login';

/**
 * The synthetic email an account should sign in with, when its verified phone
 * is another one; null when there is nothing to change: an account with a
 * real email, without a verified phone, or already in step.
 */
export function pendingPhoneLogin(
  email: string | null | undefined,
  verifiedPhone: string | null | undefined,
): string | null {
  if (!email || !isPhoneAuthEmail(email)) return null;
  const phone = normalizeMxPhone(verifiedPhone);
  if (!phone) return null;
  const target = phoneAuthEmail(phone);
  return target === email.toLowerCase() ? null : target;
}

/**
 * What a fresh Cognito access token says about a confirmed phone (X7), as the
 * code of an error, or null when the operator already signs in with it. Only
 * for the message: the token trigger did the change and decides it again
 * every time it issues a token.
 */
export function phoneLoginProblem(
  accessToken: string,
): typeof PHONE_LOGIN_TAKEN | typeof PHONE_LOGIN_PENDING | null {
  const claims = decodeJwtPayload(accessToken) ?? {};
  const text = (value: unknown) => (typeof value === 'string' ? value : null);
  if (!pendingPhoneLogin(text(claims.app_email), text(claims.app_phone))) return null;
  return claims[PHONE_LOGIN_CLAIM] === 'taken' ? PHONE_LOGIN_TAKEN : PHONE_LOGIN_PENDING;
}

/**
 * Whether Cognito already verified this phone for the signed-in account: its
 * code is spent, so a retry goes on without it (X7). Cognito is asked, not
 * the saved token, which still has the old phone when the refresh is what
 * failed. In doubt, false: the code is checked as usual.
 */
export async function isPhoneAlreadyVerified(
  client: Pick<CognitoClient, 'getUser'>,
  accessToken: string,
  phone: string,
): Promise<boolean> {
  try {
    const { attributes } = await client.getUser(accessToken);
    return (
      attributes.phone_number_verified === 'true' &&
      normalizeMxPhone(attributes.phone_number) === normalizeMxPhone(phone)
    );
  } catch {
    return false;
  }
}
