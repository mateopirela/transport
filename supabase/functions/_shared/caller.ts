// Who calls a browser-facing function: the platform user id of the session in
// `Authorization: Bearer …`, or null when the session is not valid. The id
// never comes from the body.
//
//   - On Supabase (default) Auth answers: GET /auth/v1/user with the caller's
//     own token. It refuses forged and expired tokens, the anon and service
//     keys (they have no user), ended sessions and deleted accounts.
//   - On AWS (AWS21, DATA_BACKEND=aws) there is no Supabase Auth. The Lambda
//     runtime passes `verifyCaller` (infra/functions/edge/cognito-caller.ts),
//     which checks the Cognito access token and asks Cognito whether the
//     session is still alive. With it, /auth/v1/user is never called.
//
// This only says who the caller is. What they may do (role, second factor,
// suspended company) is decided by Postgres, in the RPCs each function calls.

export type VerifyCaller = (token: string) => Promise<string | null>;

export interface CallerDependencies {
  fetch: (input: string, init: RequestInit) => Promise<Response>;
  /** Only the Lambda runtime passes it, when the data is on AWS. */
  verifyCaller?: VerifyCaller;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** Throws when the session could not be checked (an outage is not a 401). */
export async function callerIdOf(
  supabaseUrl: string,
  anonKey: string,
  authorization: string,
  deps: CallerDependencies,
): Promise<string | null> {
  if (deps.verifyCaller) {
    const id = await deps.verifyCaller(authorization.replace(/^Bearer /u, '').trim());
    return id !== null && UUID.test(id) ? id : null;
  }
  const response = await deps.fetch(`${supabaseUrl}/auth/v1/user`, {
    method: 'GET',
    headers: { apikey: anonKey, Authorization: authorization },
  });
  if (!response.ok) return null;
  const user = (await response.json().catch(() => null)) as { id?: unknown } | null;
  return typeof user?.id === 'string' && UUID.test(user.id) ? user.id : null;
}
