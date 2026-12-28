// The small QR on the back of the INE (D16-E4): it opens a page of the INE,
// which the admin reads when reviewing the document. attach_ine_qr saves it
// and checks it again (is_ine_url); ine-qr.test.ts and the pgTAP suite
// 82_identity_base share their cases.
import { normalizeOfficialUrl, OFFICIAL_QR_URL_MAX } from './official-url';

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
export const INE_QR_URL_MAX = OFFICIAL_QR_URL_MAX;

/**
 * The address of the INE a QR holds, in the form attach_ine_qr saves, or null
 * when the QR is something else. The URL parser decides the host (so
 * `https://ine.mx.evil.com`, `https://evil.com/?ine.mx` and
 * `https://ine.mx@evil.com` are not the INE): https, ine.mx or a subdomain,
 * without user, password or port.
 */
export function normalizeIneQrUrl(input: string | null | undefined): string | null {
  return normalizeOfficialUrl(input, 'ine.mx');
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
