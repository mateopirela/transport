// The web's own endpoints for its Client Components (AWS20). On AWS the
// session is a Cognito token in an httpOnly cookie, so the browser asks this
// server and the server calls AWS with the token. Each endpoint has a closed
// list of operations; none forwards an address or a path the browser chose.

export const BROWSER_API = {
  /** Signed S3 uploads (app/api/archivos). */
  files: '/api/archivos',
  /** Edge Functions on Lambda (app/api/funciones). */
  functions: '/api/funciones',
} as const;

/** Largest JSON body of these endpoints: they carry ids, sizes and paths, never files. */
export const MAX_BODY_BYTES = 4096;

/**
 * Whether a request with the session cookie comes from this site's own pages
 * (CSRF). The cookies are SameSite=Lax, so another site's POST does not carry
 * them; on top of that the body must be JSON (a form cannot send it, and a
 * script on another site needs a CORS preflight nobody answers) and the
 * browser itself must say the request is same-origin: `Sec-Fetch-Site`, which
 * no page can set, or in browsers without it an `Origin` equal to the host.
 */
export function isSameOriginJson(headers: Headers): boolean {
  const type = headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (type !== 'application/json') return false;
  const site = headers.get('sec-fetch-site');
  if (site !== null) return site === 'same-origin';
  const origin = headers.get('origin');
  // Behind Amplify the public host arrives in X-Forwarded-Host (as Next.js reads it for Server Actions).
  const host = headers.get('x-forwarded-host')?.split(',')[0]?.trim() || headers.get('host');
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * The JSON body, or null when it is not JSON or is larger than
 * MAX_BODY_BYTES. The read stops at the limit, so a body without
 * Content-Length is never held whole.
 */
export async function readSmallJson(request: Request): Promise<unknown> {
  if (Number(request.headers.get('content-length') ?? '0') > MAX_BODY_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for (;;) {
    const { done, value } = (await reader.read()) as ReadableStreamReadResult<Uint8Array>;
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  try {
    return JSON.parse(text + decoder.decode()) as unknown;
  } catch {
    return null;
  }
}

/** A JSON answer no cache keeps (signed URLs, a user's own results). */
export function privateJson(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

/**
 * Posts JSON from a Client Component to one of these endpoints. A redirect
 * (the proxy sends an ended session to /login) is an error, never an answer.
 */
export function postToServer(path: string, body: string): Promise<Response> {
  return fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    credentials: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
  });
}
