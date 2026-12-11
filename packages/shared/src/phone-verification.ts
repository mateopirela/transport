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
import type { phoneVerificationCopy } from './copy/identity';
import type { UserRole } from './enums';
import { isE164Phone } from './phone';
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

const ERROR_CODES: Record<string, PhoneVerificationError> = {
  otp_expired: 'code_rejected',
  phone_exists: 'phone_taken',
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
