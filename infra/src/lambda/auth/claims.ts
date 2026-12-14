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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}
