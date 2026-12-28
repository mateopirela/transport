// The QR of the Constancia de Situación Fiscal (X1): the SAT prints it in the
// "Cédula de Identificación Fiscal" box at the top of the constancia (Anexo 1
// de la RMF 2026, primera modificación, DOF 17-07-2026, apartado B.1). It opens
// the SAT's "Validador QR", which shows the taxpayer's data as the SAT has them
// today. attach_csf_qr saves it and checks it again (is_sat_url); csf-qr.test.ts
// and the pgTAP suite 86_csf_qr share their cases.
//
// The host: the validator is served at
// https://siat.sat.gob.mx/app/qr/faces/pages/mobile/validadorqr.jsf (checked
// on 2026-12-13: the page answers with the title "Validador QR"). The Anexo
// only prints the QR as a picture and does not spell out the address, so any
// https page of sat.gob.mx or a subdomain is accepted, which covers siat and
// any host the SAT moves it to without letting a look-alike in.
import { normalizeOfficialUrl, OFFICIAL_QR_URL_MAX } from './official-url';

/** The SAT's QR validator, as documented above. */
export const SAT_QR_VALIDATOR_HOST = 'siat.sat.gob.mx';

/** The documents that carry it: the constancia (D16). */
export const CSF_QR_REQUIREMENT_CODES = ['tax_status_certificate'] as const;

export function acceptsCsfQr(requirementCode: string | null | undefined): boolean {
  return (CSF_QR_REQUIREMENT_CODES as readonly (string | null | undefined)[]).includes(
    requirementCode,
  );
}

/** Longest URL attach_csf_qr saves. */
export const CSF_QR_URL_MAX = OFFICIAL_QR_URL_MAX;

/**
 * The page of the SAT a QR holds, in the form attach_csf_qr saves, or null:
 * https, sat.gob.mx or a subdomain (siat.sat.gob.mx), without user, password
 * or port. `https://sat.gob.mx.evil.com` and `https://sat.gob.mx@evil.com` are
 * not the SAT.
 */
export function normalizeCsfQrUrl(input: string | null | undefined): string | null {
  return normalizeOfficialUrl(input, 'sat.gob.mx');
}

/**
 * What the QR says about the constancia: the validator takes `D3=<idCIF>_<RFC>`
 * (D1 and D2 pick the service). This shape comes from constancias in use, not
 * from a published specification, so a QR without it is only a warning. Null
 * when the address is not the SAT or does not carry it.
 */
export function csfQrPayload(
  url: string | null | undefined,
): { idCif: string; rfc: string } | null {
  const safe = normalizeCsfQrUrl(url);
  if (!safe) return null;
  const d3 = new URL(safe).searchParams.get('D3');
  const match = d3 ? /^(\d{11})_([A-ZÑ&\d]{12,13})$/u.exec(d3.trim().toUpperCase()) : null;
  return match ? { idCif: match[1] ?? '', rfc: match[2] ?? '' } : null;
}

/** What the admin's review shows of a constancia: the link, "no escaneado", or nothing. */
export type CsfQrState =
  { state: 'not_applicable' } | { state: 'missing' } | { state: 'scanned'; url: string };

export function csfQrState(
  requirementCode: string | null | undefined,
  url: string | null | undefined,
): CsfQrState {
  if (!acceptsCsfQr(requirementCode)) return { state: 'not_applicable' };
  // Checked again before it becomes a link.
  const safe = normalizeCsfQrUrl(url);
  return safe ? { state: 'scanned', url: safe } : { state: 'missing' };
}
