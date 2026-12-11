// The small QR on the back of the INE (D16-E4): it opens a page of the INE,
// which the admin reads when reviewing the document. attach_ine_qr saves it
// and checks it again (is_ine_url); ine-qr.test.ts and the pgTAP suite
// 82_identity_base share their cases.

/** The documents that may carry it: the official ids of D16. */
export const INE_QR_REQUIREMENT_CODES = [
  'legal_representative_id',
  'operator_official_id',
] as const;

export function acceptsIneQr(requirementCode: string | null | undefined): boolean {
  return (INE_QR_REQUIREMENT_CODES as readonly (string | null | undefined)[]).includes(
    requirementCode,
  );
}

/** Longest URL attach_ine_qr saves. */
export const INE_QR_URL_MAX = 2000;

/** Whatever attach_ine_qr does not accept after the host goes percent-encoded. */
const NOT_A_URL_CHARACTER = /[^A-Za-z0-9._~:/?#@!$&'()*+,;=%[\]-]/gu;

/**
 * The address of the INE a QR holds, in the form attach_ine_qr saves, or null
 * when the QR is something else. The URL parser decides the host (so
 * `https://ine.mx.evil.com`, `https://evil.com/?ine.mx` and
 * `https://ine.mx@evil.com` are not the INE): https, ine.mx or a subdomain,
 * without user, password or port.
 */
export function normalizeIneQrUrl(input: string | null | undefined): string | null {
  if (typeof input !== 'string') return null;
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '' || url.port !== '') return null;
  const host = url.hostname.toLowerCase();
  if (host !== 'ine.mx' && !/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+ine\.mx$/u.test(host)) return null;
  // Built from the parsed host, so nothing else can end up in its place.
  const path = url.pathname.startsWith('/') ? url.pathname : `/${url.pathname}`;
  const rest = `${path}${url.search}${url.hash}`.replace(NOT_A_URL_CHARACTER, encodeURIComponent);
  const normalized = `https://${host}${rest}`;
  return normalized.length <= INE_QR_URL_MAX ? normalized : null;
}

/** What the admin's review shows of a document: the link, "no escaneado", or nothing. */
export type IneQrState =
  { state: 'not_applicable' } | { state: 'missing' } | { state: 'scanned'; url: string };

export function ineQrState(
  requirementCode: string | null | undefined,
  url: string | null | undefined,
): IneQrState {
  if (!acceptsIneQr(requirementCode)) return { state: 'not_applicable' };
  // Checked again before it becomes a link.
  const safe = normalizeIneQrUrl(url);
  return safe ? { state: 'scanned', url: safe } : { state: 'missing' };
}
