import { PutSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

/**
 * Custom resource of the TransportApi stack (AWS8): copies the public keys
 * (JWKS) of the Cognito user pool into the secret PostgREST reads as
 * PGRST_JWT_SECRET.
 *
 * PostgREST verifies tokens against keys in its configuration and cannot
 * download a JWKS by itself, and its task runs in isolated subnets with no
 * route to the internet. This function runs outside the VPC on every create
 * or update of the resource (a new pool, a new issuer), downloads
 * `<issuer>/.well-known/jwks.json`, checks it and stores it. The keys are
 * public; they live in Secrets Manager only so the task definition holds no
 * configuration in plain text.
 *
 * The issuer must be a Cognito user pool of this region: the function never
 * fetches any other URL. Nothing of the response is logged.
 */

export interface CustomResourceEvent {
  RequestType: 'Create' | 'Update' | 'Delete';
  ResponseURL: string;
  StackId: string;
  RequestId: string;
  LogicalResourceId: string;
  PhysicalResourceId?: string;
  ResourceProperties: { ServiceToken?: string; Issuer?: string; SecretArn?: string };
}

export interface Jwk {
  kty: string;
  kid: string;
  alg?: string;
  use?: string;
  n?: string;
  e?: string;
}

export interface JwksSyncDeps {
  region: string;
  fetch: typeof fetch;
  putSecret: (secretArn: string, value: string) => Promise<void>;
  timeoutMs?: number;
}

/** `https://cognito-idp.<region>.amazonaws.com/<region>_<id>`, nothing else. */
export function isCognitoIssuer(issuer: unknown, region: string): issuer is string {
  if (typeof issuer !== 'string') return false;
  const escaped = region.replace(/[^a-z0-9-]/gu, '');
  return new RegExp(
    `^https://cognito-idp\\.${escaped}\\.amazonaws\\.com/${escaped}_[A-Za-z0-9]{1,64}$`,
    'u',
  ).test(issuer);
}

const BASE64URL = /^[A-Za-z0-9_-]+$/u;

/**
 * The signing keys of a JWKS, as PostgREST should trust them: RSA public keys
 * with an id, for signatures (Cognito signs with RS256). Anything else in
 * the document (or a private key part) makes it invalid.
 */
export function parseJwks(body: unknown): { keys: Jwk[] } {
  if (
    typeof body !== 'object' ||
    body === null ||
    !Array.isArray((body as { keys?: unknown }).keys)
  ) {
    throw new Error('The JWKS has no keys array');
  }
  const keys = (body as { keys: unknown[] }).keys.map((raw): Jwk => {
    if (typeof raw !== 'object' || raw === null) throw new Error('A JWKS key is not an object');
    const key = raw as Record<string, unknown>;
    if ('d' in key || 'p' in key || 'q' in key) throw new Error('The JWKS holds a private key');
    if (key.kty !== 'RSA') throw new Error('A JWKS key is not RSA');
    if (typeof key.kid !== 'string' || key.kid === '') throw new Error('A JWKS key has no kid');
    if (key.alg !== undefined && key.alg !== 'RS256') throw new Error('A JWKS key is not RS256');
    if (key.use !== undefined && key.use !== 'sig')
      throw new Error('A JWKS key is not for signatures');
    if (typeof key.n !== 'string' || !BASE64URL.test(key.n) || key.n.length < 340) {
      throw new Error('A JWKS key has no RSA modulus of 2048 bits or more');
    }
    if (typeof key.e !== 'string' || !BASE64URL.test(key.e))
      throw new Error('A JWKS key has no exponent');
    return { kty: 'RSA', kid: key.kid, alg: 'RS256', use: 'sig', n: key.n, e: key.e };
  });
  if (keys.length === 0) throw new Error('The JWKS has no keys');
  return { keys };
}

export async function fetchJwks(
  issuer: string,
  deps: Pick<JwksSyncDeps, 'fetch' | 'timeoutMs'>,
): Promise<{ keys: Jwk[] }> {
  const response = await deps.fetch(`${issuer}/.well-known/jwks.json`, {
    redirect: 'error',
    signal: AbortSignal.timeout(deps.timeoutMs ?? 10_000),
  });
  if (!response.ok) throw new Error(`The JWKS answered HTTP ${response.status}`);
  return parseJwks(await response.json());
}

/** Does the work of one event; returns the physical id. Throws on failure. */
export async function syncJwks(event: CustomResourceEvent, deps: JwksSyncDeps): Promise<string> {
  const physicalId = event.PhysicalResourceId ?? `jwks-${event.LogicalResourceId}`;
  // Deleting the resource leaves the secret to its own removal policy.
  if (event.RequestType === 'Delete') return physicalId;

  const { Issuer: issuer, SecretArn: secretArn } = event.ResourceProperties;
  if (!isCognitoIssuer(issuer, deps.region))
    throw new Error('Issuer is not a Cognito user pool of this region');
  if (typeof secretArn !== 'string' || !secretArn.startsWith('arn:'))
    throw new Error('SecretArn is missing');
  const jwks = await fetchJwks(issuer, deps);
  await deps.putSecret(secretArn, JSON.stringify(jwks));
  return physicalId;
}

/** Sends the CloudFormation answer to the presigned URL of the event. */
export async function respond(
  event: CustomResourceEvent,
  outcome: { ok: true; physicalId: string } | { ok: false; physicalId: string; reason: string },
  fetchImpl: typeof fetch,
): Promise<void> {
  const body = JSON.stringify({
    Status: outcome.ok ? 'SUCCESS' : 'FAILED',
    Reason: outcome.ok ? 'OK' : outcome.reason,
    PhysicalResourceId: outcome.physicalId,
    StackId: event.StackId,
    RequestId: event.RequestId,
    LogicalResourceId: event.LogicalResourceId,
    Data: {},
  });
  const response = await fetchImpl(event.ResponseURL, {
    method: 'PUT',
    // The presigned URL is signed without a content type.
    headers: { 'content-type': '', 'content-length': String(Buffer.byteLength(body)) },
    body,
  });
  if (!response.ok) throw new Error(`CloudFormation answered HTTP ${response.status}`);
}

export function createHandler(deps: JwksSyncDeps) {
  return async (event: CustomResourceEvent): Promise<void> => {
    const fallbackId = event.PhysicalResourceId ?? `jwks-${event.LogicalResourceId}`;
    let outcome: Parameters<typeof respond>[1];
    try {
      outcome = { ok: true, physicalId: await syncJwks(event, deps) };
    } catch (error) {
      // Only the message: our own errors never carry keys, URLs or tokens.
      const reason = error instanceof Error ? error.message : 'Unknown error';
      console.error('JWKS sync failed:', reason);
      outcome = { ok: false, physicalId: fallbackId, reason };
    }
    await respond(event, outcome, deps.fetch);
  };
}

const secrets = new SecretsManagerClient({});

export const handler = createHandler({
  region: process.env.AWS_REGION ?? 'us-east-1',
  fetch: (input, init) => fetch(input, init),
  putSecret: async (secretArn, value) => {
    await secrets.send(new PutSecretValueCommand({ SecretId: secretArn, SecretString: value }));
  },
});
