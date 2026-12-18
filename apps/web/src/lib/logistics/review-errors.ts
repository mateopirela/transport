/**
 * Maps errors raised by the logistics review and invitation RPCs
 * (`logistics_review_document`, `logistics_invite_account`, ...) to Spanish
 * messages that are safe to show in the UI.
 *
 * The RPCs raise exceptions whose message starts with a stable snake_case code.
 */

export const REVIEW_ERROR_CODES = [
  'not_authenticated',
  'forbidden',
  'document_not_found',
  'entity_not_found',
  'document_already_validated',
  'document_not_reviewable',
  'invalid_decision',
  'reason_required',
  'invalid_contact',
  'invalid_invite_role',
  'invite_already_exists',
  'account_already_exists',
] as const;

export type ReviewErrorCode = (typeof REVIEW_ERROR_CODES)[number];

export const REVIEW_ERROR_FALLBACK =
  'No se pudo completar la acción. Inténtalo de nuevo.';

const REVIEW_ERROR_MESSAGES: Record<ReviewErrorCode, string> = {
  not_authenticated: 'Tu sesión expiró. Inicia sesión de nuevo.',
  forbidden: 'No tienes permiso para realizar esta acción.',
  document_not_found: 'No encontramos el documento.',
  entity_not_found: 'No encontramos el registro solicitado.',
  document_already_validated:
    'Este documento ya fue validado automáticamente y no requiere revisión.',
  document_not_reviewable:
    'Este documento no está pendiente de revisión manual.',
  invalid_decision: 'La decisión de revisión no es válida.',
  reason_required:
    'Escribe un motivo para rechazar o solicitar una corrección.',
  invalid_contact: 'Ingresa un correo o teléfono válido.',
  invalid_invite_role: 'Solo puedes invitar a clientes o transportistas.',
  invite_already_exists: 'Ya existe una invitación pendiente para este contacto.',
  account_already_exists: 'Ya existe una cuenta con este contacto.',
};

export interface ReviewRpcError {
  message?: string | null;
  code?: string | null;
  details?: string | null;
  hint?: string | null;
}

export function isReviewErrorCode(value: string): value is ReviewErrorCode {
  return (REVIEW_ERROR_CODES as readonly string[]).includes(value);
}

/**
 * Extracts the known error code from an RPC error, if any.
 */
export function getReviewErrorCode(
  error: ReviewRpcError | null | undefined,
): ReviewErrorCode | null {
  if (!error) return null;

  const haystack = [error.message, error.details, error.hint]
    .filter((part): part is string => typeof part === 'string')
    .join(' ')
    .toLowerCase();

  for (const code of REVIEW_ERROR_CODES) {
    if (haystack.includes(code)) return code;
  }

  // Postgres insufficient_privilege raised by role checks.
  if (error.code === '42501') return 'forbidden';

  return null;
}

/**
 * Returns a Spanish, user-facing message for an RPC error.
 */
export function mapReviewError(
  error: ReviewRpcError | null | undefined,
): string {
  const code = getReviewErrorCode(error);
  return code ? REVIEW_ERROR_MESSAGES[code] : REVIEW_ERROR_FALLBACK;
}