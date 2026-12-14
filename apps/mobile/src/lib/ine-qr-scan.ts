import { normalizeDocumentQrUrl, type DocumentQrKind } from '@transport/shared';

// Reading the QR on the back of the INE with the camera (W4, D16-E4). Pure:
// which code is the small one, and when to say that what the camera sees is
// not it. The back has three QRs: the small one opens a page of the INE, the
// two big ones are encrypted and only the INE's own apps read them. The QR of
// the constancia (X1) is read the same way, with `kind` = 'csf'.

/**
 * The page of the INE (or of the SAT, for a constancia) a code holds, in the
 * form its RPC saves, or null. A QR printed with `http://` is taken to the
 * same page over https, the only thing that is ever saved; the host is
 * checked as always.
 */
export function ineUrlOfCode(data: string, kind: DocumentQrKind = 'ine'): string | null {
  return normalizeDocumentQrUrl(kind, data.trim().replace(/^http:\/\//iu, 'https://'));
}

/** The other codes the camera has been seeing, in epoch milliseconds. */
export interface OtherCodes {
  since: number;
  last: number;
}

/**
 * How long the camera has to see only other codes before the person is told:
 * the three QRs enter the frame together and any of them can be read first.
 */
export const OTHER_CODE_HINT_MS = 1500;
/** Without a code for this long, the count starts again. */
const OTHER_CODE_GAP_MS = 2000;

/** What a code read at `now` means: the page of the INE, or one more of the others. */
export function readCode(
  other: OtherCodes | null,
  data: string,
  now: number,
  kind: DocumentQrKind = 'ine',
): { url: string; other: null; hint: false } | { url: null; other: OtherCodes; hint: boolean } {
  const url = ineUrlOfCode(data, kind);
  if (url !== null) return { url, other: null, hint: false };
  const since = other && now - other.last <= OTHER_CODE_GAP_MS ? other.since : now;
  return { url: null, other: { since, last: now }, hint: now - since >= OTHER_CODE_HINT_MS };
}
