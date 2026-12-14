// Service credential for PostgREST on AWS (AWS13, docs/release.md §7.13).
//
// The Lambdas of AWS9, `confirm` of the storage signer (AWS6) and
// dispatch-notifications call PostgREST with the database role
// `service_role`. On Supabase they send the project's static service role
// key. On AWS there is no such key: each function mints a short JWT and
// signs it with an asymmetric KMS key (RSA 2048, RS256). The private key
// never leaves KMS, only roles tagged for it may sign (the key policy denies
// every other principal), and PostgREST trusts the public key next to the
// Cognito keys (infra/src/lambda/api/jwks-sync.ts).
//
// Every token says who it is for and what it is:
//
//   header  { alg: RS256, typ: JWT, kid: transport-service-<key id> }
//   payload { iss: transport-service, aud: transport-postgrest,
//             role: service_role, token_use: service, sub: <function>,
//             iat, exp: iat + 10 min, jti }
//
// PostgREST checks the signature, `exp` and `aud` (PGRST_JWT_AUD) and then
// auth.check_request() (infra/postgres/compat/08_service_credential.sql) checks the
// rest: a service_role token without this issuer, audience, token_use or with
// a longer life is refused, and a token of this issuer never runs as anything
// but service_role. The token lives only in the memory of the function; it is
// never logged, returned or stored.

export const SERVICE_TOKEN_ISSUER = 'transport-service';
export const SERVICE_TOKEN_AUDIENCE = 'transport-postgrest';
export const SERVICE_TOKEN_ROLE = 'service_role';
export const SERVICE_TOKEN_USE = 'service';
/** Life of a token. auth.check_request() refuses anything above 15 minutes. */
export const SERVICE_TOKEN_TTL_SECONDS = 600;
/**
 * A cached token is reused while it has at least this long left, so it never
 * expires during an invocation (the longest function runs 300 s, catalog.ts).
 */
export const SERVICE_TOKEN_MIN_REMAINING_SECONDS = 360;
/** The kid of the keys of this credential in the JWKS of PostgREST. */
export const SERVICE_KID_PREFIX = 'transport-service-';

const KEY_ARN = /^arn:aws[a-z-]*:kms:[a-z0-9-]+:\d{12}:key\/([0-9a-f-]{36}|mrk-[0-9a-f]{32})$/u;

/** The KMS key id of a key ARN, or null when it is not a KMS key ARN. */
export function keyIdOf(keyArn: string): string | null {
  return KEY_ARN.exec(keyArn)?.[1] ?? null;
}

/** The kid PostgREST matches against its JWKS for tokens of this key. */
export function kidOf(keyArn: string): string {
  const id = keyIdOf(keyArn);
  if (!id) throw new Error('Not a KMS key ARN');
  return `${SERVICE_KID_PREFIX}${id}`;
}

export function base64url(bytes: Uint8Array | string): string {
  return Buffer.from(bytes).toString('base64url');
}

export interface ServiceClaims {
  readonly iss: string;
  readonly aud: string;
  readonly role: string;
  readonly token_use: string;
  readonly sub: string;
  readonly iat: number;
  readonly exp: number;
  readonly jti: string;
}

export function serviceClaims(subject: string, nowSeconds: number, jti: string): ServiceClaims {
  return {
    iss: SERVICE_TOKEN_ISSUER,
    aud: SERVICE_TOKEN_AUDIENCE,
    role: SERVICE_TOKEN_ROLE,
    token_use: SERVICE_TOKEN_USE,
    sub: subject,
    iat: nowSeconds,
    exp: nowSeconds + SERVICE_TOKEN_TTL_SECONDS,
    jti,
  };
}

/** `<header>.<payload>` of a JWT, the bytes RS256 signs. */
export function signingInput(kid: string, claims: ServiceClaims): string {
  const header = { alg: 'RS256', typ: 'JWT', kid };
  return `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;
}

/** Signs a SHA-256 digest with RSASSA-PKCS1-v1_5 (KMS: kms.ts). */
export type DigestSigner = (digest: Uint8Array) => Promise<Uint8Array>;

export interface ServiceTokenOptions {
  readonly keyArn: string;
  /** Who asks: the function's name, the `sub` of its tokens. */
  readonly subject: string;
  readonly sign: DigestSigner;
  readonly now?: () => number;
  readonly randomId?: () => string;
}

const SUBJECT = /^[a-z0-9][a-z0-9-]{0,62}$/u;

/**
 * A source of service tokens for one function: one KMS call every few
 * minutes per Lambda container, concurrent callers share it. A failure is
 * not cached (the next call tries again) and never carries the token.
 */
export function createServiceTokenSource(options: ServiceTokenOptions): () => Promise<string> {
  const kid = kidOf(options.keyArn);
  if (!SUBJECT.test(options.subject)) throw new Error('Invalid service token subject');
  const now = options.now ?? Date.now;
  const randomId = options.randomId ?? (() => crypto.randomUUID());
  let cached: { token: string; exp: number } | null = null;
  let pending: Promise<string> | null = null;

  const mint = async (): Promise<string> => {
    const iat = Math.floor(now() / 1000);
    const claims = serviceClaims(options.subject, iat, randomId());
    const input = signingInput(kid, claims);
    const digest = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input)),
    );
    const signature = await options.sign(digest);
    if (signature.length < 256) throw new Error('The signature is not RSA 2048 or more');
    const token = `${input}.${base64url(signature)}`;
    cached = { token, exp: claims.exp };
    return token;
  };

  return async () => {
    const nowSeconds = Math.floor(now() / 1000);
    if (cached && cached.exp - nowSeconds >= SERVICE_TOKEN_MIN_REMAINING_SECONDS) {
      return cached.token;
    }
    pending ??= mint().finally(() => {
      pending = null;
    });
    return pending;
  };
}

/** The payload of a JWT, without checking anything; null if it is not one. */
export function decodePayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const value: unknown = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Whether a bearer token a caller sent asks for the service role: ours (this
 * issuer) or any token with `role: service_role`, such as Supabase's service
 * key. The browser-facing functions refuse those before doing anything, so a
 * leaked service token can never be replayed through them.
 */
export function isServiceToken(token: string): boolean {
  const payload = decodePayload(token);
  if (!payload) return false;
  return (
    payload.iss === SERVICE_TOKEN_ISSUER ||
    payload.role === SERVICE_TOKEN_ROLE ||
    payload.token_use === SERVICE_TOKEN_USE
  );
}
