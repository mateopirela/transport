// The address a QR of an official document holds: the INE credential
// (ine-qr.ts, D16-E4) and the Constancia de Situación Fiscal (csf-qr.ts). Both
// are saved by an RPC that checks them again in Postgres (is_ine_url,
// is_sat_url), so the form produced here is the one those accept.

/** Longest URL attach_ine_qr and attach_csf_qr save. */
export const OFFICIAL_QR_URL_MAX = 2000;

/** Whatever the RPCs do not accept after the host goes percent-encoded. */
const NOT_A_URL_CHARACTER = /[^A-Za-z0-9._~:/?#@!$&'()*+,;=%[\]-]/gu;

const LABEL = '[a-z0-9]([a-z0-9-]*[a-z0-9])?';

/**
 * `input` in canonical form when it is an https page of `domain` or one of its
 * subdomains, else null. The URL parser decides the host, so
 * `https://<domain>.evil.com`, `https://evil.com/?<domain>` and
 * `https://<domain>@evil.com` are refused, as are a user, a password and a port.
 */
export function normalizeOfficialUrl(
  input: string | null | undefined,
  domain: string,
): string | null {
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
  const escaped = domain.replace(/\./gu, '\\.');
  if (host !== domain && !new RegExp(`^(${LABEL}\\.)+${escaped}$`, 'u').test(host)) return null;
  // Built from the parsed host, so nothing else can end up in its place.
  const path = url.pathname.startsWith('/') ? url.pathname : `/${url.pathname}`;
  const rest = `${path}${url.search}${url.hash}`.replace(NOT_A_URL_CHARACTER, encodeURIComponent);
  const normalized = `https://${host}${rest}`;
  return normalized.length <= OFFICIAL_QR_URL_MAX ? normalized : null;
}
