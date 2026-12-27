import { createHash, timingSafeEqual } from 'node:crypto';

// Access password of a web that is not public (AWS16): the staging web on
// Amplify, before it shows a copy of real data. deploy-aws.yml sets
// WEB_ACCESS_PASSWORD there as a secret variable, with a new value in every
// deployment; production, Vercel and local development leave it unset and
// stay open. It is one more door, not the authorization: the platform still
// asks for its own sign-in, and RLS decides what each account reads.

/** The user name of the browser's prompt. */
export const WEB_ACCESS_USER = 'transport';

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * The 401 that makes the browser ask for the password, or null when the
 * request may go on (no password is set, or it carries the right one).
 */
export function webAccessDenied(
  authorization: string | null,
  password = process.env.WEB_ACCESS_PASSWORD,
): Response | null {
  if (!password) return null;
  const sent = /^basic +([a-z0-9+/=]+)$/iu.exec(authorization ?? '')?.[1];
  // Digests have the same length, so the comparison takes the same time
  // whatever was sent.
  const expected = digest(`${WEB_ACCESS_USER}:${password}`);
  if (sent && timingSafeEqual(digest(Buffer.from(sent, 'base64').toString('utf8')), expected)) {
    return null;
  }
  return new Response(null, {
    status: 401,
    headers: {
      'WWW-Authenticate': 'Basic realm="Transport staging", charset="UTF-8"',
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}
