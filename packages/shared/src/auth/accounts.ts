import { PENDING_COMPANY_KEY } from '../sign-up-steps';
import { decodeJwtPayload, SIGNUP_ATTRIBUTE } from './cognito';

// Accounts created or changed in Cognito reach Postgres (AWS12). Supabase
// Auth wrote auth.users itself; on AWS the apps call
// public.cognito_sync_account (infra/postgres/compat/09_cognito_accounts.sql)
// with the user's access token after a sign-in and after confirming a
// phone. The id, the email and the phone come from the token; what travels
// here is only the sign-up form's metadata, which Supabase also took from the
// client.

/** The sign-up metadata both apps send (the user metadata Supabase keeps today). */
export interface SignupMetadata {
  role: string;
  full_name: string;
  /** Missing only for the employee of a client, whose link asks for no phone (N8). */
  phone?: string;
  terms_version: string;
  pending_company_kind?: string;
  /** SHA-256 of the link of a client's employee (N8): what lets the account go without a phone. */
  client_invitation?: string;
  [PENDING_COMPANY_KEY]?: unknown;
}

/** The longest value of the custom attribute (Cognito's limit for custom strings). */
export const SIGNUP_METADATA_MAX_LENGTH = 2048;

/**
 * The metadata as the value of custom:signup. A company too long for the
 * attribute (many business units) is left out: the account then registers
 * it at /completar-registro, the same screen a failed registration ends on.
 */
export function encodeSignupMetadata(metadata: SignupMetadata): string {
  const full = JSON.stringify(metadata);
  if (full.length <= SIGNUP_METADATA_MAX_LENGTH) return full;
  const { [PENDING_COMPANY_KEY]: _company, ...rest } = metadata;
  return JSON.stringify(rest).slice(0, SIGNUP_METADATA_MAX_LENGTH);
}

/** The metadata of a custom:signup value, or {} when there is none or it is broken. */
export function parseSignupMetadata(value: unknown): Record<string, unknown> {
  if (typeof value !== 'string') return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** The metadata of custom:signup in an ID token, or {} when there is none or it is broken. */
export function signupMetadataFromIdToken(
  idToken: string | null | undefined,
): Record<string, unknown> {
  if (!idToken) return {};
  return parseSignupMetadata(decodeJwtPayload(idToken)?.[SIGNUP_ATTRIBUTE]);
}

/** The metadata without the pending company, once it is registered. */
export function withoutPendingCompany(metadata: Record<string, unknown>): string {
  const { [PENDING_COMPANY_KEY]: _company, ...rest } = metadata;
  return JSON.stringify(rest);
}

/** The part of a supabase-js client this needs (the AWS data client of either app). */
interface RpcClient {
  rpc(
    fn: string,
    args?: Record<string, unknown>,
  ): PromiseLike<{ error: { code?: string; message?: string } | null }>;
}

/**
 * Creates the caller's auth.users row (and so its profile) the first time,
 * or brings a phone Cognito verified into it. Safe to call on every sign-in.
 */
export async function syncCognitoAccount(
  client: unknown,
  idToken: string | null | undefined,
): Promise<{ error: { code?: string; message?: string } | null }> {
  const metadata = signupMetadataFromIdToken(idToken);
  // The function is AWS only: it is not in the generated Supabase types.
  return (client as RpcClient).rpc('cognito_sync_account', {
    p_metadata: Object.keys(metadata).length > 0 ? metadata : null,
  });
}

/**
 * The same call straight to PostgREST on AWS with a given access token, for
 * a session that is not stored yet (the app syncs before it saves the
 * session, so its screens never see an account without a profile).
 */
export async function syncCognitoAccountWithToken(options: {
  /** Base URL of the data API (resolveDataConfig). */
  url: string;
  accessToken: string;
  idToken: string | null | undefined;
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
}): Promise<{ error: { code?: string; message?: string } | null }> {
  const send = options.fetch ?? ((input, init) => fetch(input, init));
  const metadata = signupMetadataFromIdToken(options.idToken);
  let response: Response;
  try {
    response = await send(`${options.url.replace(/\/+$/u, '')}/rest/v1/rpc/cognito_sync_account`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${options.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ p_metadata: Object.keys(metadata).length > 0 ? metadata : null }),
    });
  } catch {
    return { error: { code: 'network_error', message: 'Network request failed' } };
  }
  if (response.ok) return { error: null };
  const body = (await response.json().catch(() => ({}))) as { code?: unknown; message?: unknown };
  return {
    error: {
      code: typeof body.code === 'string' ? body.code : String(response.status),
      message: typeof body.message === 'string' ? body.message : 'cognito_sync_account failed',
    },
  };
}
