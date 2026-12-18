// redeem-invitation with the accounts in Cognito (AWS22). The Lambda runtime
// passes `invitedAccounts` when the data is on AWS; handler.ts checks the
// request, the rate limits and the kind of the link exactly as on Supabase
// and then calls one of the two functions below. No AWS SDK here: the client
// is infra/functions/edge/cognito-accounts.ts.
//
// An account lives in two systems and no transaction covers both, so:
//
//   operator: Cognito first (the username is the synthetic email of the
//   phone, unique in the pool: of two simultaneous redemptions only one
//   creates it), then one Postgres transaction that writes the account, the
//   profile, the operator and the used link (infra/postgres/compat/
//   10_cognito_invitations.sql). That commit is the moment the invitation is
//   redeemed. If anything fails before it, the Cognito account is deleted and
//   the link is still good. If the process dies in between, the account left
//   in Cognito has no row in Postgres (it can do nothing) and the next
//   attempt with that phone removes it.
//
//   operator_access_reset: the link is used first (single use), then the
//   password changes in Cognito and the old sessions end. An operator whose
//   account was still only in Supabase gets it in Cognito with the same id.
//   If Cognito does not take the password, the link is given back.
//
// Nothing here logs the phone, the email, the password or the token.
import { phoneAuthEmail } from '../../../packages/shared/src/phone.ts';
import type {
  AccessResetRedeemValues,
  OperatorRedeemValues,
} from '../../../packages/shared/src/schemas/redeem.ts';
import type { Logger } from '../../../packages/shared/src/observability/logger.ts';
import { isInvalidInvitation, UpstreamError } from './upstream.ts';

export type AccountErrorReason =
  /** The username already has an account in Cognito. */
  | 'exists'
  /** The account still lives only in Supabase (Pre sign-up trigger, AWS12). */
  | 'in_supabase'
  | 'password_rejected'
  /** Anything else, a lost answer included: the call may have worked. */
  | 'unavailable';

export class AccountError extends Error {
  override readonly name = 'AccountError';
  constructor(
    readonly reason: AccountErrorReason,
    message: string,
  ) {
    super(message);
  }
}

export interface InvitedAccount {
  /** Cognito's own immutable username: never the email, which can change hands. */
  username: string;
  /** The platform user id its tokens carry (`app_user_id`). */
  userId: string;
  createdAt: number;
}

/** The accounts of the user pool. Every method throws AccountError. */
export interface InvitedAccounts {
  find(email: string): Promise<InvitedAccount | null>;
  /**
   * X7: the username of the account with this platform id when its sign-in
   * changed to another phone; null when it never did.
   */
  findMoved(userId: string): Promise<string | null>;
  /**
   * Creates the account without a usable password and without sending
   * anything. Returns its username. `checkSupabase`: refuse (`in_supabase`)
   * when Supabase still has that email.
   */
  create(input: {
    email: string;
    userId: string;
    fullName?: string;
    checkSupabase: boolean;
  }): Promise<string>;
  setPassword(username: string, password: string): Promise<void>;
  signOutEverywhere(username: string): Promise<void>;
  /** An account that is already gone is not an error. */
  remove(username: string): Promise<void>;
}

export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>;

export type CognitoRedeemError =
  | 'invalid_invitation'
  | 'phone_taken'
  | 'email_taken'
  | 'redeem_in_progress'
  | 'password_rejected'
  | 'password_not_saved'
  | 'sessions_not_revoked'
  | 'upstream_error';

export type CognitoRedeemOutcome =
  { ok: true; email: string } | { ok: false; error: CognitoRedeemError; status: number };

interface Deps {
  accounts: InvitedAccounts;
  rpc: Rpc;
  log: Logger;
  now?: () => number;
}

/**
 * How old an account without a row in Postgres must be before another attempt
 * may remove it. Longer than the Lambda can live (catalog.ts, 60 s), so the
 * attempt that created it is over.
 */
export const LEFTOVER_AGE_MS = 2 * 60 * 1000;
const ATTEMPTS = 3;

const refuse = (error: CognitoRedeemError, status: number): CognitoRedeemOutcome => ({
  ok: false,
  error,
  status,
});

const reasonOf = (error: unknown): AccountErrorReason =>
  error instanceof AccountError ? error.reason : 'unavailable';

/** Cognito passwords have no whitespace (`[\S]+`); ours may. */
const cognitoRefuses = (password: string) => /\s/u.test(password);

/**
 * The nonce of an attempt's provisioning ticket, from the random id of the
 * account it creates. So whoever finds the account later can cancel that
 * attempt's ticket and no other: two retries may clean up the same leftover
 * while one of them already issued its own. The id is as unguessable as a
 * random nonce, and no user can present one: on AWS only the service role
 * writes auth.users with a nonce (cognito_sync_account drops it).
 */
async function ticketNonce(userId: string): Promise<string> {
  const bytes = new TextEncoder().encode(`operator-invitation:${userId.toLowerCase()}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function retry(action: () => Promise<void>): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await action();
    } catch (error) {
      if (attempt >= ATTEMPTS) throw error;
    }
  }
}

/** Deletes an account this function created. Never throws: a leftover is removed by the next attempt. */
async function discard(username: string, { accounts, log }: Deps): Promise<void> {
  try {
    await retry(() => accounts.remove(username));
  } catch (error) {
    log.error('the Cognito account could not be removed', { error });
  }
}

/**
 * The Cognito account of `email` with the platform id `userId`: created now,
 * or the one that already carries that id. An account of an attempt that died
 * halfway (no row in Postgres, older than LEFTOVER_AGE_MS) is removed first.
 */
async function claimAccount(
  input: { email: string; userId: string; fullName?: string; checkSupabase: boolean },
  deps: Deps,
): Promise<{ username: string; created: boolean } | { refused: 'taken' | 'in_progress' }> {
  const { accounts, rpc, log, now = Date.now } = deps;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return { username: await accounts.create(input), created: true };
    } catch (error) {
      const reason = reasonOf(error);
      if (reason === 'in_supabase') return { refused: 'taken' };
      const existing = await accounts.find(input.email);
      if (existing?.userId === input.userId) {
        // The operator's own account, or the one just created when its answer
        // was lost. Not `created`: in doubt, an access reset never deletes it.
        return { username: existing.username, created: false };
      }
      if (reason !== 'exists') throw error;
      // Gone since create() saw it, or a second account in a row: someone
      // else is working on this phone right now.
      if (!existing || attempt > 1) return { refused: 'in_progress' };
      if (now() - existing.createdAt < LEFTOVER_AGE_MS) return { refused: 'in_progress' };
      const orphan = await rpc('cancel_cognito_operator_service', {
        p_user_id: existing.userId,
        p_email: input.email,
        p_nonce: await ticketNonce(existing.userId),
      });
      if (orphan !== true) return { refused: 'taken' };
      await accounts.remove(existing.username);
      log.warn('removed a Cognito account that no redemption finished');
    }
  }
}

export async function redeemOperatorWithCognito(
  values: OperatorRedeemValues,
  deps: Deps,
): Promise<CognitoRedeemOutcome> {
  const { accounts, rpc, log } = deps;
  const { token, fullName, phone, password, email, termsVersion } = values;
  if (cognitoRefuses(password)) return refuse('password_rejected', 400);

  const authEmail = phoneAuthEmail(phone);
  const userId = crypto.randomUUID();
  const nonce = await ticketNonce(userId);
  const refused = (reason: string) => log.info('redeem refused', { kind: 'operator', reason });
  const phoneTaken = () => rpc('operator_phone_taken_service', { p_phone: phone });

  let username: string;
  try {
    // Before touching Cognito: an operator who has not moved from Supabase
    // must never find their phone held by a half-made account.
    if ((await phoneTaken()) !== false) {
      refused('phone_taken');
      return refuse('phone_taken', 409);
    }
    const claimed = await claimAccount(
      { email: authEmail, userId, fullName, checkSupabase: true },
      deps,
    );
    if ('refused' in claimed) {
      // The other redemption may have finished meanwhile.
      const taken = claimed.refused === 'taken' || (await phoneTaken()) !== false;
      refused(taken ? 'phone_taken' : 'in_progress');
      return refuse(taken ? 'phone_taken' : 'redeem_in_progress', 409);
    }
    username = claimed.username;
  } catch (error) {
    log.error('the Cognito account could not be created', { error });
    return refuse('upstream_error', 502);
  }

  try {
    await accounts.setPassword(username, password);
  } catch (error) {
    // Postgres does not know this account yet: it just goes away.
    await discard(username, deps);
    if (reasonOf(error) === 'password_rejected') {
      refused('password_rejected');
      return refuse('password_rejected', 400);
    }
    log.error('the password could not be set', { error });
    return refuse('upstream_error', 502);
  }

  try {
    // Only the attempt that holds the Cognito account issues the ticket.
    await rpc('issue_operator_provisioning_ticket_service', { p_email: authEmail, p_nonce: nonce });
    await rpc('redeem_operator_invitation_cognito_service', {
      p_token: token,
      p_user_id: userId,
      p_nonce: nonce,
      p_full_name: fullName,
      p_phone: phone,
      p_email: email ?? null,
      p_terms_version: termsVersion ?? null,
    });
  } catch (error) {
    // The answer may be lost with the redemption committed or still running:
    // Postgres says which, and stops one that has not started.
    let absent: unknown;
    try {
      absent = await rpc('cancel_cognito_operator_service', {
        p_user_id: userId,
        p_email: authEmail,
        p_nonce: nonce,
      });
      if (typeof absent !== 'boolean') throw new Error('malformed answer');
    } catch (cancelError) {
      // Unknown: the account stays. If it was not redeemed, the next attempt
      // with this phone removes it.
      log.error('compensation failed: account kept', { userId, error: cancelError });
      return refuse('upstream_error', 502);
    }
    if (!absent) {
      log.warn('redeem answer lost but the redemption committed', { userId });
      log.info('redeemed', { kind: 'operator', userId });
      return { ok: true, email: authEmail };
    }
    await discard(username, deps);
    if (isInvalidInvitation(error)) {
      refused('invalid_invitation');
      return refuse('invalid_invitation', 404);
    }
    if (error instanceof UpstreamError && error.api.code === '23505') {
      refused('phone_taken');
      return refuse('phone_taken', 409);
    }
    log.error('redeem_operator_invitation_cognito_service failed', { error });
    return refuse('upstream_error', 502);
  }

  log.info('redeemed', { kind: 'operator', userId });
  return { ok: true, email: authEmail };
}

/** What a Logística employee types in the invitation form. */
export interface LogisticsRedeemValues {
  token: string;
  fullName: string;
  email: string;
  phone: string;
  password: string;
  termsVersion?: string;
}

/**
 * Redeems the invitation of a Logística employee. Same two-system order as
 * the operator: Cognito first (the username is the real email of the
 * employee), then one Postgres transaction that writes the profile, the
 * `logistics_staff` row and uses the link (expiry, single use and revoked
 * links are checked there). If anything fails before it, the Cognito account
 * is deleted and the link is still good.
 *
 * Second factor: the Postgres call is made with `p_require_second_factor`
 * so the role never signs in without it. Nothing here makes it optional.
 */
export async function redeemLogisticsWithCognito(
  values: LogisticsRedeemValues,
  deps: Deps,
): Promise<CognitoRedeemOutcome> {
  const { accounts, rpc, log } = deps;
  const { token, fullName, phone, termsVersion } = values;
  const password = values.password;
  if (cognitoRefuses(password)) return refuse('password_rejected', 400);

  const email = values.email.trim().toLowerCase();
  const userId = crypto.randomUUID();
  const nonce = await ticketNonce(userId);
  const refused = (reason: string) => log.info('redeem refused', { kind: 'logistics', reason });

  let username: string;
  try {
    const claimed = await claimAccount({ email, userId, fullName, checkSupabase: true }, deps);
    if ('refused' in claimed) {
      const taken = claimed.refused === 'taken';
      refused(taken ? 'email_taken' : 'in_progress');
      return refuse(taken ? 'email_taken' : 'redeem_in_progress', 409);
    }
    username = claimed.username;
  } catch (error) {
    log.error('the Cognito account could not be created', { error });
    return refuse('upstream_error', 502);
  }

  try {
    await accounts.setPassword(username, password);
  } catch (error) {
    await discard(username, deps);
    if (reasonOf(error) === 'password_rejected') {
      refused('password_rejected');
      return refuse('password_rejected', 400);
    }
    log.error('the password could not be set', { error });
    return refuse('upstream_error', 502);
  }

  try {
    await rpc('issue_operator_provisioning_ticket_service', { p_email: email, p_nonce: nonce });
    await rpc('redeem_logistics_invitation_cognito_service', {
      p_token: token,
      p_user_id: userId,
      p_nonce: nonce,
      p_full_name: fullName,
      p_email: email,
      p_phone: phone,
      p_terms_version: termsVersion ?? null,
      p_require_second_factor: true,
    });
  } catch (error) {
    // The answer may be lost with the redemption committed or still running:
    // Postgres says which, and stops one that has not started.
    let absent: unknown;
    try {
      absent = await rpc('cancel_cognito_operator_service', {
        p_user_id: userId,
        p_email: email,
        p_nonce: nonce,
      });
      if (typeof absent !== 'boolean') throw new Error('malformed answer');
    } catch (cancelError) {
      // Unknown: the account stays. If it was not redeemed, the next attempt
      // with this email removes it.
      log.error('compensation failed: account kept', { userId, error: cancelError });
      return refuse('upstream_error', 502);
    }
    if (!absent) {
      log.warn('redeem answer lost but the redemption committed', { userId });
      log.info('redeemed', { kind: 'logistics', userId });
      return { ok: true, email };
    }
    await discard(username, deps);
    if (isInvalidInvitation(error)) {
      refused('invalid_invitation');
      return refuse('invalid_invitation', 404);
    }
    if (error instanceof UpstreamError && error.api.code === '23505') {
      refused('email_taken');
      return refuse('email_taken', 409);
    }
    log.error('redeem_logistics_invitation_cognito_service failed', { error });
    return refuse('upstream_error', 502);
  }

  log.info('redeemed', { kind: 'logistics', userId });
  return { ok: true, email };
}

export async function redeemAccessResetWithCognito(
  { token, password }: AccessResetRedeemValues,
  deps: Deps,
): Promise<CognitoRedeemOutcome> {
  const { accounts, rpc, log } = deps;
  const kind = 'operator_access_reset';
  if (cognitoRefuses(password)) return refuse('password_rejected', 400);

  let profileId: string;
  try {
    const rows = await rpc('redeem_operator_invitation_service', {
      p_token: token,
      p_user_id: null,
    });
    const row = Array.isArray(rows) ? (rows[0] as { profile_id?: unknown } | undefined) : null;
    if (typeof row?.profile_id !== 'string') throw new Error('redeem returned no profile id');
    profileId = row.profile_id;
  } catch (error) {
    if (isInvalidInvitation(error)) {
      log.info('redeem refused', { kind, reason: 'invalid_invitation' });
      return refuse('invalid_invitation', 404);
    }
    // The link is not given back here: with a lost answer it may be another
    // request that used it.
    log.error('redeem_operator_invitation_service failed', { error });
    return refuse('upstream_error', 502);
  }

  // From here the link is used by this request: every failure gives it back.
  const giveBack = async (error: CognitoRedeemError, status: number) => {
    try {
      if ((await rpc('reopen_access_reset_service', { p_token: token })) === true) {
        return refuse(error, status);
      }
      log.error('the reset link was not given back', { profileId });
    } catch (reopenError) {
      log.error('reopen_access_reset_service failed', { profileId, error: reopenError });
    }
    // The link stays used: the operator needs another one.
    return refuse('password_not_saved', 500);
  };

  let account: { username: string; created: boolean } | null = null;
  let email: string;
  try {
    const login = await rpc('operator_login_email_service', { p_user_id: profileId });
    if (typeof login !== 'string') throw new Error('the operator has no sign-in email');
    email = login;
    // The operator's own account, with its id: whether Supabase still has it
    // does not matter (checkSupabase), because this is how it moves.
    // X7: Postgres learns of a phone that became the sign-in with the next
    // token. Until then its email is the old one, and looking for it would
    // find nobody and create a second account of the same operator.
    const moved = await accounts.findMoved(profileId);
    const claimed = moved
      ? { username: moved, created: false }
      : await claimAccount({ email, userId: profileId, checkSupabase: false }, deps);
    if ('refused' in claimed) {
      log.error('the sign-in of the operator belongs to another Cognito account', { profileId });
      return await giveBack('redeem_in_progress', 409);
    }
    account = claimed;
    await accounts.setPassword(account.username, password);
  } catch (error) {
    // An account made just now would leave the operator without their old
    // password: it goes away and they keep signing in as before.
    if (account?.created) await discard(account.username, deps);
    if (reasonOf(error) === 'password_rejected') {
      log.info('redeem refused', { kind, reason: 'password_rejected' });
      return giveBack('password_rejected', 400);
    }
    log.error('the new password was not saved in Cognito', { profileId, error });
    return giveBack('upstream_error', 502);
  }

  // The reset is complete only once the old sessions are gone: a stolen
  // refresh token must not outlive it. A new account has none.
  if (!account.created) {
    const { username } = account;
    try {
      await retry(() => accounts.signOutEverywhere(username));
    } catch (error) {
      log.error('the sessions could not be ended', { profileId, error });
      return refuse('sessions_not_revoked', 500);
    }
  }

  log.info('redeemed', { kind, profileId });
  return { ok: true, email };
}
