import type { createServerClient } from '@supabase/ssr';
import {
  parseAccountPhoneStatus,
  phoneVerificationStep,
  sessionAuthTimes,
  TERMS_VERSION,
  type PhoneVerificationStep,
  type SessionAuthTimes,
  type TaxpayerType,
  type Database,
  type UserRole,
  type VerificationStatus,
} from '@transport/shared';

import { awsViewerClaims } from './data-backend';

export type Supabase = ReturnType<typeof createServerClient<Database>>;

/** The signed-in user with their profile and company, as RLS lets them see it. */
export interface ViewerDetails {
  userId: string;
  role: UserRole;
  fullName: string | null;
  company: {
    id: string;
    legalName: string;
    rfc: string;
    /** Persona moral or física, as registered (W7: not read from the RFC). */
    taxpayerType: TaxpayerType;
    status: VerificationStatus;
    statusReason: string | null;
    /** A hombre-camión (D13): the Gerente also drives. */
    isOwnerOperator: boolean;
  } | null;
  /** Whether the account accepted the current version of the terms (I1). */
  termsAccepted: boolean;
  /** What is left to do about the phone (D15-E4); `none` with the setting off. */
  phoneStep: PhoneVerificationStep;
  /** `aal2` once the session confirmed the second factor (R5, D46). */
  aal: 'aal1' | 'aal2';
  /** The Auth session (the JWT's `session_id`), or null when the claim is missing. */
  sessionId: string | null;
  /** When the session was authenticated (the JWT's `amr`), for its limits (D46). */
  authTimes: SessionAuthTimes | null;
}

/**
 * Loads the current user. `getClaims` verifies the JWT (never trust the
 * cookie's session as-is on the server); the profile comes through RLS.
 * A client for PostgREST on AWS (DATA_BACKEND=aws, AWS8) brings the claims
 * of its Cognito access token instead, which PostgREST verifies when the
 * profile is read with it.
 */
export async function loadViewer(supabase: Supabase): Promise<ViewerDetails | null> {
  const fromAws = awsViewerClaims(supabase);
  const { data, error } = fromAws
    ? { data: { claims: await fromAws() }, error: null }
    : await supabase.auth.getClaims();
  const claims = data?.claims;
  const userId = claims?.sub;
  if (error || !claims || !userId) return null;

  const [{ data: profile }, phone] = await Promise.all([
    supabase
      .from('profiles')
      .select(
        'role, full_name, company:companies(id, legal_name, rfc, taxpayer_type, status, status_reason, is_owner_operator), terms_acceptances(terms_version)',
      )
      .eq('id', userId)
      .eq('terms_acceptances.terms_version', TERMS_VERSION)
      .maybeSingle(),
    supabase.rpc('account_phone_status'),
  ]);
  if (!profile) return null;
  // A status that cannot be read asks for nothing: the screen is a step of
  // the entry, not what authorizes (Postgres checks the phone where it does),
  // and it must not lock every account out.
  const phoneStatus = parseAccountPhoneStatus(phone.data);

  const { company } = profile;
  return {
    userId,
    role: profile.role,
    fullName: profile.full_name,
    company: company && {
      id: company.id,
      legalName: company.legal_name,
      rfc: company.rfc,
      taxpayerType: company.taxpayer_type,
      status: company.status,
      statusReason: company.status_reason,
      isOwnerOperator: company.is_owner_operator,
    },
    termsAccepted: profile.terms_acceptances.length > 0,
    phoneStep: phoneStatus ? phoneVerificationStep(phoneStatus, profile.role) : 'none',
    aal: claims.aal === 'aal2' ? 'aal2' : 'aal1',
    sessionId: typeof claims.session_id === 'string' ? claims.session_id : null,
    authTimes: sessionAuthTimes(claims.amr),
  };
}
