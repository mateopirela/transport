/**
 * What the Pre sign-up trigger answers for an email Supabase still has
 * (AWS12). The apps and redeem-invitation (AWS22) look for it in Cognito's
 * error. In its own file because importing the trigger starts its clients.
 */
export const ACCOUNT_IN_SUPABASE = 'ACCOUNT_IN_SUPABASE';
