// What a function behind the data API's CloudFront distribution (AWS15) uses
// to know a request went through CloudFront and AWS WAF, and who sent it.
// Shared by the Edge Functions on Lambda (runtime.ts) and the storage signer
// (AWS6). No dependency besides node:crypto, so both bundles stay small.
//
// Why a secret header and not CloudFront origin access control (OAC): with
// OAC the function URL needs IAM auth and CloudFront signs every origin
// request, which (1) replaces the user's `Authorization: Bearer` header the
// handlers read, and (2) for POST and PUT needs the client to send the
// SHA-256 of the body in `x-amz-content-sha256` (CloudFront Developer Guide,
// "Restrict access to an AWS Lambda function URL origin"). Every call of the
// web and the app is a POST with the user's token, some of them multipart.

import { timingSafeEqual } from 'node:crypto';

/**
 * The header CloudFront adds to every origin request of a function (an
 * origin custom header). Its value is a generated secret (functions-stack.ts,
 * storage-stack.ts) that never leaves AWS.
 */
export const ORIGIN_SECRET_HEADER = 'x-transport-origin';

/** The key of that value in its secret (and in the env of an Edge Function). */
export const ORIGIN_SECRET_NAME = 'EDGE_ORIGIN_SECRET';

/**
 * The viewer's address, set by the distribution's viewer request function
 * from `event.viewer.ip` (it replaces any value the viewer sent). Trusted only
 * next to a valid origin secret.
 */
export const VIEWER_IP_HEADER = 'x-transport-viewer-ip';

/**
 * Constant-time comparison of the origin header with the secret. False when
 * either is missing: without its secret a function answers nobody.
 */
export function isFromEdge(
  header: string | null | undefined,
  secret: string | null | undefined,
): boolean {
  if (!header || !secret) return false;
  const given = Buffer.from(header, 'utf8');
  const expected = Buffer.from(secret, 'utf8');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/u;
const IPV6 = /^[0-9a-f:.]{2,45}$/iu;

/** The viewer address CloudFront sent, if it looks like an IP address. */
export function viewerIpFrom(value: string | null | undefined): string | null {
  const ip = (value ?? '').trim();
  if (IPV4.test(ip) && ip.split('.').every((part) => Number(part) <= 255)) return ip;
  if (ip.includes(':') && IPV6.test(ip)) return ip.toLowerCase();
  return null;
}

/** Reads one secret string; undefined when it has none. */
export type SecretStringReader = (secretId: string) => Promise<string | undefined>;

const ORIGIN_SECRET_TTL_MS = 5 * 60 * 1000;

/**
 * The origin secret (`{ "EDGE_ORIGIN_SECRET": "…" }`), cached for 5 minutes
 * like the other secrets of the functions. Null when it cannot be read: the
 * caller then refuses the request. A read error is not cached, so a brief
 * Secrets Manager failure does not refuse requests for five minutes.
 */
export function originSecretLoader(
  read: SecretStringReader,
  secretId: string,
): () => Promise<string | null> {
  let cached: { at: number; value: string | null } | null = null;
  return async () => {
    if (!secretId) return null;
    if (cached && Date.now() - cached.at < ORIGIN_SECRET_TTL_MS) return cached.value;
    let value: string | null;
    try {
      const parsed: unknown = JSON.parse((await read(secretId)) ?? 'null');
      const secret =
        typeof parsed === 'object' && parsed !== null
          ? (parsed as Record<string, unknown>)[ORIGIN_SECRET_NAME]
          : undefined;
      value = typeof secret === 'string' && secret ? secret : null;
    } catch {
      // A failed read refuses this request only; the next one reads again.
      return null;
    }
    cached = { at: Date.now(), value };
    return value;
  };
}
