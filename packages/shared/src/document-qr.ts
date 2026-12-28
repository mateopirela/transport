// The two QRs a document can carry, for the screens that read either one:
// the INE's (ine-qr.ts, D16-E4) and the constancia's (csf-qr.ts, X1).
import { acceptsCsfQr, normalizeCsfQrUrl } from './csf-qr';
import { acceptsIneQr, normalizeIneQrUrl } from './ine-qr';

export type DocumentQrKind = 'ine' | 'csf';

/** Which QR a requirement carries, or null. */
export function documentQrKind(requirementCode: string | null | undefined): DocumentQrKind | null {
  if (acceptsIneQr(requirementCode)) return 'ine';
  if (acceptsCsfQr(requirementCode)) return 'csf';
  return null;
}

/** The address of the QR of `kind`, in the form its RPC saves, or null. */
export function normalizeDocumentQrUrl(
  kind: DocumentQrKind,
  input: string | null | undefined,
): string | null {
  return kind === 'csf' ? normalizeCsfQrUrl(input) : normalizeIneQrUrl(input);
}

/** The RPC that saves it: attach_ine_qr or attach_csf_qr. */
export const DOCUMENT_QR_RPC = { ine: 'attach_ine_qr', csf: 'attach_csf_qr' } as const;
