import 'server-only';

import {
  pendingCompanyOf,
  signupMetadataFromIdToken,
  syncCognitoAccount,
  withoutPendingCompany,
  type CognitoClient,
  type CognitoSession,
} from '@transport/shared';

import type { AuthErrorKey } from '../auth-errors';
import { createAwsDataClient, webDataConfig } from '../data-backend';
import { registerCompany } from './company';

// After a Cognito sign-in with the data on AWS (AWS12): Postgres learns of
// the account (public.cognito_sync_account creates its auth.users row, and
// so its profile, the first time) and the company saved at sign-up is
// registered, as registerPendingCompany does with Supabase's user metadata.
// The session is the one just issued, so this does not depend on the
// cookies written in the same request.

export type CognitoSignInFollowUp =
  | { status: 'ok' }
  /** The account could not be written to Postgres: the sign-in does not go on. */
  | { status: 'sync_failed' }
  /** The pending company failed (e.g. a taken RFC): /completar-registro says why. */
  | { status: 'company_failed'; error: AuthErrorKey };

export async function afterCognitoSignIn(
  client: CognitoClient,
  session: CognitoSession,
): Promise<CognitoSignInFollowUp> {
  const data = webDataConfig();
  // With the data on Supabase there is no auth.users to write (AWS7 mode).
  if (data.backend !== 'aws') return { status: 'ok' };
  const db = createAwsDataClient(data.url, async () => session.accessToken);

  const { error } = await syncCognitoAccount(db, session.idToken);
  if (error) {
    console.error('cognito_sync_account failed', error.code ?? 'unknown');
    return { status: 'sync_failed' };
  }

  const metadata = signupMetadataFromIdToken(session.idToken);
  const company = pendingCompanyOf(metadata);
  if (!company) return { status: 'ok' };
  const { data: profile } = await db
    .from('profiles')
    .select('role, company_id')
    .eq('id', session.userId)
    .maybeSingle();
  if (!profile || profile.company_id) return { status: 'ok' };
  if (profile.role !== 'shipper' && profile.role !== 'manager') return { status: 'ok' };
  const result = await registerCompany(db, company, {
    // Best effort: register_company refuses a second company anyway.
    clearPending: () =>
      client.updateSignupMetadata(session.accessToken, withoutPendingCompany(metadata)),
  });
  return result.error ? { status: 'company_failed', error: result.error } : { status: 'ok' };
}
