import type { authCopy, RedeemableKind } from '@transport/shared';

import { publicFunctionsCaller } from '../functions/browser';

// Client-side call of `redeem-invitation` (G2): the person has no account
// yet, so the browser calls it without a session (the function validates the
// token in Postgres): the Edge Function of Supabase with the anon key, or the
// Lambda when the data is on AWS (AWS22, accounts in Cognito). Never through
// this site's server: the limit per address must see the visitor's.

export type RedeemErrorKey = keyof typeof authCopy.invitation.errors;

export type RedeemOutcome =
  { ok: true; kind: RedeemableKind; email?: string } | { ok: false; error: RedeemErrorKey };

/** Codes of the function's JSON answers (handler.ts) mapped to copy keys. */
const ERRORS: Record<string, RedeemErrorKey> = {
  invalid_invitation: 'invalid',
  // Client employee invitations: an expired, revoked or already used link
  // reads the same as an invalid one (no detail leaks to the visitor).
  invitation_expired: 'invalid',
  invitation_revoked: 'invalid',
  invitation_used: 'invalid',
  phone_taken: 'phoneTaken',
  redeem_in_progress: 'inProgress',
  password_rejected: 'passwordRejected',
  rate_limited: 'rateLimited',
  password_not_saved: 'passwordNotSaved',
  sessions_not_revoked: 'sessionsNotRevoked',
};

async function errorKey(error: unknown): Promise<RedeemErrorKey> {
  const context = (error as { context?: unknown })?.context;
  if (context instanceof Response) {
    const body = (await context.json().catch(() => ({}))) as { error?: unknown };
    if (typeof body.error === 'string' && Object.hasOwn(ERRORS, body.error)) {
      return ERRORS[body.error] ?? 'generic';
    }
  }
  return 'generic';
}

export async function redeemInvitation(body: {
  token: string;
  password: string;
  fullName?: string;
  phone?: string;
  email?: string;
  /** The version of the terms accepted with the checkbox (I1). */
  termsVersion?: string;
}): Promise<RedeemOutcome> {
  const caller = await publicFunctionsCaller();
  if (!caller) return { ok: false, error: 'generic' };
  const { data, error } = await caller.functions.invoke<{ kind: RedeemableKind; email?: string }>(
    'redeem-invitation',
    { body },
  );
  if (error || !data) return { ok: false, error: await errorKey(error) };
  return { ok: true, kind: data.kind, ...(data.email ? { email: data.email } : {}) };
}

/**
 * Redeems the invitation of a client company employee. Only the email and the
 * password travel (plus the accepted terms version): the function links the
 * new account to the company that invited them, from the token alone, so the
 * browser cannot choose a company, name or phone.
 */
export async function redeemClientEmployeeInvitation(body: {
  token: string;
  email: string;
  password: string;
  termsVersion?: string;
}): Promise<RedeemOutcome> {
  return redeemInvitation({
    token: body.token,
    email: body.email,
    password: body.password,
    ...(body.termsVersion ? { termsVersion: body.termsVersion } : {}),
  });
}
