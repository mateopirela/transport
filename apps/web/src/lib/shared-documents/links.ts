// Documents shared with the shipper (G6): the viewer route and the signed URL
// it redirects to. Pure, so the route and its tests share one definition.
import { uuidField } from '@transport/shared';

/** Viewer of a shared document in the shipper area (redirects to a 60 s signed URL). */
export const sharedDocumentHref = (shareId: string) =>
  `/cliente/viajes/documento-compartido?id=${encodeURIComponent(shareId)}`;

/** The share id of the viewer route, or null when it is malformed. */
export function parseShareId(value: string | null): string | null {
  const parsed = uuidField.safeParse(value);
  return parsed.success ? parsed.data : null;
}

const SIGNED_PATH = /^\/storage\/v1\/object\/sign\/documents\/[^?#]+\?token=[^#&]+$/u;

/**
 * Absolute signed URL for the path the Edge Function returned, on the
 * Supabase URL the web already uses. Anything else (another bucket, another
 * host, an absolute URL) is refused, so the redirect never leaves Storage.
 */
export function signedDocumentUrl(supabaseUrl: string, signedPath: unknown): string | null {
  if (typeof signedPath !== 'string' || !SIGNED_PATH.test(signedPath)) return null;
  try {
    const base = new URL(supabaseUrl);
    if (!['http:', 'https:'].includes(base.protocol)) return null;
    const url = new URL(`${base.origin}${base.pathname.replace(/\/+$/u, '')}${signedPath}`);
    return url.origin === base.origin ? url.toString() : null;
  } catch {
    return null;
  }
}

/** A presigned GET of the files bucket (virtual-hosted, regional endpoint of S3). */
const S3_HOST = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]\.s3\.[a-z0-9-]+\.amazonaws\.com$/u;

/**
 * The URL to redirect to from the answer of `shared-document-url`: the
 * Supabase signed path (`signedPath`) or, with files in S3 (AWS14), the
 * presigned S3 URL (`signedUrl`). An S3 URL is accepted only over https, on
 * an S3 host, inside the `documents` folder and signed; anything else is
 * refused, so the redirect never goes anywhere else. Without Supabase
 * (`supabaseUrl` null, the web on AWS) only the S3 URL is possible.
 */
export function sharedDocumentRedirect(
  supabaseUrl: string | null,
  answer: { signedPath?: unknown; signedUrl?: unknown } | null | undefined,
): string | null {
  if (answer?.signedUrl === undefined) {
    return supabaseUrl ? signedDocumentUrl(supabaseUrl, answer?.signedPath) : null;
  }
  if (typeof answer.signedUrl !== 'string') return null;
  try {
    const url = new URL(answer.signedUrl);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.port) {
      return null;
    }
    if (!S3_HOST.test(url.hostname) || !url.pathname.startsWith('/documents/')) return null;
    if (url.pathname.includes('/../') || !url.searchParams.get('X-Amz-Signature')) return null;
    return url.toString();
  } catch {
    return null;
  }
}
