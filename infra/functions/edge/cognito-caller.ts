// Who calls a Lambda function, from a Cognito session (AWS21). On AWS it
// takes the place of Supabase's GET /auth/v1/user for the handlers that act
// with the service credential on behalf of a user (supabase/functions/
// _shared/caller.ts). Two checks, and both must pass:
//
// 1. The token, with AWS's own library (aws-jwt-verify) and the public keys of
//    the user pool: signature (RS256, by kid), issuer (our pool), app client
//    (`client_id`), `token_use` = `access` and expiry. Then what
//    auth.check_request() asks in Postgres: `role` = `authenticated` and an
//    `app_user_id` uuid, which is the id auth.uid() returns to PostgREST.
//    Anon keys, ID tokens, service tokens and tokens of another pool stop here.
// 2. The session, with Cognito's GetUser and that same token. A signature
//    stays valid until it expires (1 hour) even after a sign-out or after the
//    account is disabled or deleted; GetUser refuses those at once, as
//    Supabase Auth does. It needs no AWS credentials.
//
// A refused session is null (401). When the keys or Cognito cannot be reached
// it throws (502): never a user, and never a sign-out because of an outage.
// Nothing here logs, and no error carries the token.

import { CognitoJwtVerifier } from 'aws-jwt-verify';
import {
  FetchError,
  JwksValidationError,
  JwkValidationError,
  WaitPeriodNotYetEndedJwkError,
} from 'aws-jwt-verify/error';
import { SimpleJwksCache } from 'aws-jwt-verify/jwk';
import type { VerifyCaller } from '../../../supabase/functions/_shared/caller.ts';
import {
  CognitoAuthError,
  createCognitoClient,
  type CognitoFetch,
} from '../../../packages/shared/src/auth/cognito.ts';

export interface CognitoCallerSettings {
  /** `<region>_<id>`: the issuer and the keys come from it. */
  readonly userPoolId: string;
  /** The app clients whose tokens are accepted (web and mobile). */
  readonly clientIds: readonly string[];
}

export interface CognitoCallerDeps {
  /** Calls Cognito's API (GetUser). */
  readonly fetch: CognitoFetch;
  /** Downloads the JWKS; the library's own HTTPS fetcher by default. */
  readonly fetchJwks?: (uri: string) => Promise<ArrayBuffer>;
}

/** Time Cognito has to answer GetUser. */
export const GET_USER_TIMEOUT_MS = 5000;
/** A Cognito access token is about 1 KB; anything far bigger is not one. */
const MAX_TOKEN_LENGTH = 8192;

const USER_POOL_ID = /^([a-z]{2}(?:-[a-z]+)+-\d)_[A-Za-z0-9]{1,64}$/u;
const CLIENT_ID = /^[a-z0-9]{20,128}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * Errors of the library that are ours or Cognito's, not the caller's token.
 * ParameterValidationError is not here: it is what an unknown issuer gives
 * (our own settings are checked before the verifier exists).
 */
const NOT_THE_TOKEN = [
  FetchError,
  JwksValidationError,
  JwkValidationError,
  // Right after an unknown kid the library waits before it downloads the
  // keys again: the token was not checked.
  WaitPeriodNotYetEndedJwkError,
];

/** Cognito's answers that mean the session or the account is over. */
const SESSION_OVER = new Set([
  'NotAuthorizedException',
  'UserNotFoundException',
  'UserNotConfirmedException',
  'PasswordResetRequiredException',
]);

export function createCognitoCallerVerifier(
  settings: CognitoCallerSettings,
  deps: CognitoCallerDeps,
): VerifyCaller {
  const region = USER_POOL_ID.exec(settings.userPoolId)?.[1];
  const [firstClient] = settings.clientIds;
  if (!region || !firstClient || !settings.clientIds.every((id) => CLIENT_ID.test(id))) {
    throw new Error('invalid Cognito settings');
  }
  const { fetchJwks } = deps;
  const verifier = CognitoJwtVerifier.create(
    { userPoolId: settings.userPoolId, tokenUse: 'access', clientId: [...settings.clientIds] },
    fetchJwks
      ? { jwksCache: new SimpleJwksCache({ fetcher: { fetch: (uri) => fetchJwks(uri) } }) }
      : undefined,
  );
  const cognito = createCognitoClient({ region, clientId: firstClient }, deps.fetch);

  /** Check 1: the platform user id of a valid access token, or null. */
  const userIdOf = async (token: string): Promise<string | null> => {
    let claims: Record<string, unknown>;
    try {
      claims = await verifier.verify(token);
    } catch (error) {
      if (NOT_THE_TOKEN.some((type) => error instanceof type)) {
        throw new Error(
          `the keys of the user pool are not available: ${(error as Error).message}`,
          { cause: error },
        );
      }
      return null;
    }
    // The library accepts a token without `exp`; Cognito never issues one.
    if (typeof claims.exp !== 'number' || claims.role !== 'authenticated') return null;
    const id = claims.app_user_id;
    return typeof id === 'string' && UUID.test(id) ? id.toLowerCase() : null;
  };

  return async (token) => {
    if (!token || token.length > MAX_TOKEN_LENGTH) return null;
    const userId = await userIdOf(token);
    if (!userId) return null;
    try {
      await cognito.getUser(token);
    } catch (error) {
      const type = error instanceof CognitoAuthError ? error.cognitoType : 'Error';
      if (SESSION_OVER.has(type)) return null;
      throw new Error(`Cognito could not check the session (${type})`, { cause: error });
    }
    return userId;
  };
}

/**
 * The verifier of a Lambda function, from the variables CDK sets (never from
 * a secret: runtime.ts). Undefined when they are missing or malformed; with
 * the data on AWS, runtime.ts then refuses every caller.
 */
export function callerVerifierFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): VerifyCaller | undefined {
  const userPoolId = env.COGNITO_USER_POOL_ID ?? '';
  const clientIds = (env.COGNITO_CLIENT_IDS ?? '').split(',').map((id) => id.trim());
  if (!USER_POOL_ID.test(userPoolId) || !clientIds.every((id) => CLIENT_ID.test(id))) {
    return undefined;
  }
  return createCognitoCallerVerifier(
    { userPoolId, clientIds },
    {
      fetch: (url, init) =>
        fetch(url, { ...init, signal: AbortSignal.timeout(GET_USER_TIMEOUT_MS) }),
    },
  );
}
