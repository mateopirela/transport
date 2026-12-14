// Shared by the Cognito triggers of AWS7 (docs/plan-aws.md §3 and §3.1).

/**
 * Custom attribute with the platform user id: the uuid the account has in
 * Supabase today (auth.users.id, profiles.id). Only the Migrate user trigger
 * writes it, when the account is created; the attribute is immutable and no
 * app client may write it, so a user can never point it at someone else.
 */
export const APP_USER_ID_ATTRIBUTE = 'custom:app_user_id';

/** The claim auth.uid() reads on AWS (infra/postgres/compat/02_auth.sql). */
export const APP_USER_ID_CLAIM = 'app_user_id';

/** Verified email and phone of the account, read by public.cognito_sync_account (AWS12). */
export const APP_EMAIL_CLAIM = 'app_email';
export const APP_PHONE_CLAIM = 'app_phone';

/**
 * What the sign-up form chose (role, name, phone, terms, the pending
 * company) as JSON: the user metadata Supabase keeps today (AWS12). Written
 * by the apps at sign-up, read back from the ID token at the first sign-in
 * and handed to public.cognito_sync_account, which keeps only the keys a
 * public sign-up may send.
 */
export const SIGNUP_ATTRIBUTE = 'custom:signup';
/** The longest value a custom string attribute may hold. */
export const SIGNUP_MAX_LENGTH = 2048;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}
