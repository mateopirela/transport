// Web Push (M4) with Web Crypto only: the request that carries a notice to
// the push service of a browser, encrypted for that browser (RFC 8291,
// aes128gcm of RFC 8188) and signed with the platform's keys (VAPID, RFC 8292).
// The push service sees the address and the size, never the text.
import { normalizeWebPushEndpoint } from '../../../packages/shared/src/web-push-endpoint.ts';

export interface BrowserSubscription {
  id: string;
  endpoint: string;
  /** Public key of the browser (65 bytes) and its secret (16), base64url. */
  p256dh: string;
  auth: string;
}

/** Web Crypto's key, named through the API: Node's types have no global for it. */
type Key = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

export interface VapidKeys {
  publicKey: string;
  signingKey: Key;
}

/** A notice that did not reach the browser in a day is no longer news. */
const TTL_SECONDS = 24 * 60 * 60;
/** Push services take at most 24 h. */
const TOKEN_LIFETIME_SECONDS = 12 * 60 * 60;
const RECORD_SIZE = 4096;
const P256 = { name: 'ECDH', namedCurve: 'P-256' } as const;

type Bytes = Uint8Array<ArrayBuffer>;
const utf8 = (text: string): Bytes => new TextEncoder().encode(text);

export function fromBase64Url(value: string): Bytes {
  const binary = atob(value.replace(/-/gu, '+').replace(/_/gu, '/'));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/gu, '-')
    .replace(/\//gu, '_')
    .replace(/=+$/u, '');
}

function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** The x and y of an uncompressed P-256 point, as a JWK takes them. */
function coordinates(publicKey: Uint8Array): { x: string; y: string } {
  if (publicKey.length !== 65 || publicKey[0] !== 4) throw new Error('not a P-256 public key');
  return { x: toBase64Url(publicKey.slice(1, 33)), y: toBase64Url(publicKey.slice(33)) };
}

/**
 * The keys of VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY (base64url, as
 * the command of docs/release.md §3.13 writes them). Throws when they are malformed or are
 * not a pair.
 */
export async function importVapidKeys(publicKey: string, privateKey: string): Promise<VapidKeys> {
  const jwk = { kty: 'EC', crv: 'P-256', ...coordinates(fromBase64Url(publicKey)) };
  const algorithm = { name: 'ECDSA', namedCurve: 'P-256' };
  const signingKey = await crypto.subtle.importKey(
    'jwk',
    { ...jwk, d: privateKey },
    algorithm,
    false,
    ['sign'],
  );
  const verifyKey = await crypto.subtle.importKey('jwk', jwk, algorithm, false, ['verify']);
  const probe = utf8('vapid');
  const sign = { name: 'ECDSA', hash: 'SHA-256' };
  const signature = await crypto.subtle.sign(sign, signingKey, probe);
  if (!(await crypto.subtle.verify(sign, verifyKey, signature, probe))) {
    throw new Error('the VAPID keys are not a pair');
  }
  return { publicKey, signingKey };
}

async function hkdf(salt: Bytes, secret: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    key,
    length * 8,
  );
  return new Uint8Array(bits);
}

/** `plaintext` for one browser. `fixed` is only for the example of RFC 8291. */
export async function encryptForBrowser(
  subscription: Pick<BrowserSubscription, 'p256dh' | 'auth'>,
  plaintext: string,
  fixed?: { salt: Bytes; keys: { publicKey: Key; privateKey: Key } },
): Promise<Bytes> {
  const browserKey = fromBase64Url(subscription.p256dh);
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const keys = fixed?.keys ?? (await crypto.subtle.generateKey(P256, true, ['deriveBits']));
  const ownKey = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'ECDH', public: await crypto.subtle.importKey('raw', browserKey, P256, false, []) },
      keys.privateKey,
      256,
    ),
  );
  const secret = await hkdf(
    fromBase64Url(subscription.auth),
    shared,
    concat(utf8('WebPush: info\0'), browserKey, ownKey),
    32,
  );
  const contentKey = await hkdf(salt, secret, utf8('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, secret, utf8('Content-Encoding: nonce\0'), 12);
  const body = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce },
    await crypto.subtle.importKey('raw', contentKey, 'AES-GCM', false, ['encrypt']),
    // 0x02 ends the last (and only) record.
    concat(utf8(plaintext), new Uint8Array([2])),
  );
  const header = new Uint8Array(21);
  header.set(salt);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = ownKey.length;
  return concat(header, ownKey, new Uint8Array(body));
}

/** `Authorization` for a push service: a token only that service accepts. */
export async function vapidAuthorization(
  origin: string,
  keys: VapidKeys,
  contact: string | undefined,
  nowMs: number,
): Promise<string> {
  const part = (value: unknown) => toBase64Url(utf8(JSON.stringify(value)));
  const claims = {
    aud: origin,
    exp: Math.floor(nowMs / 1000) + TOKEN_LIFETIME_SECONDS,
    ...(contact ? { sub: contact } : {}),
  };
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part(claims)}`;
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    keys.signingKey,
    utf8(unsigned),
  );
  return `vapid t=${unsigned}.${toBase64Url(new Uint8Array(signature))}, k=${keys.publicKey}`;
}

/**
 * The request for one browser, or null when its endpoint is not one of the
 * push services: the table already refuses it, and it is checked again here
 * because this is where the server connects. It never follows a redirect.
 */
export async function webPushRequest(
  subscription: BrowserSubscription,
  payload: string,
  authorization: (origin: string) => Promise<string>,
): Promise<{ url: string; init: RequestInit } | null> {
  const url = normalizeWebPushEndpoint(subscription.endpoint);
  if (!url) return null;
  return {
    url,
    init: {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Authorization: await authorization(new URL(url).origin),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(TTL_SECONDS),
      },
      body: await encryptForBrowser(subscription, payload),
    },
  };
}
