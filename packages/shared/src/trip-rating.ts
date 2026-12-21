/**
 * Validación de la evaluación de un viaje por parte del cliente.
 *
 * Reglas:
 * - Estrellas: entero de 1 a 5.
 * - Comentario: opcional, con longitud máxima.
 * - Solo se puede evaluar un viaje completado.
 *
 * Lógica pura: la base de datos (RPC `rate_trip`) vuelve a comprobar estas reglas.
 */

export const TRIP_RATING_MIN_STARS = 1;
export const TRIP_RATING_MAX_STARS = 5;
export const TRIP_RATING_COMMENT_MAX_LENGTH = 500;

/** Estado de viaje que permite evaluar. */
export const TRIP_RATING_ELIGIBLE_STATUS = 'completed';

export type TripRatingErrorCode = 'trip_not_completed' | 'invalid_stars' | 'comment_too_long';

export interface TripRatingInput {
  stars: unknown;
  comment?: string | null;
}

export interface TripRatingValue {
  stars: number;
  comment: string | null;
}

export type TripRatingValidation =
  | { ok: true; value: TripRatingValue }
  | { ok: false; errors: TripRatingErrorCode[] };

/** Indica si un viaje en este estado admite evaluación. */
export function isTripRatable(tripStatus: string | null | undefined): boolean {
  return tripStatus === TRIP_RATING_ELIGIBLE_STATUS;
}

/** Normaliza las estrellas (número o texto de formulario). Devuelve null si no son válidas. */
export function parseStars(value: unknown): number | null {
  let n: number;
  if (typeof value === 'number') {
    n = value;
  } else if (typeof value === 'string' && value.trim() !== '') {
    n = Number(value.trim());
  } else {
    return null;
  }
  if (!Number.isInteger(n)) return null;
  if (n < TRIP_RATING_MIN_STARS || n > TRIP_RATING_MAX_STARS) return null;
  return n;
}

/** Recorta el comentario; un comentario vacío se guarda como null. */
export function normalizeComment(comment: string | null | undefined): string | null {
  if (typeof comment !== 'string') return null;
  const trimmed = comment.trim();
  return trimmed === '' ? null : trimmed;
}

/** Valida una evaluación para un viaje en el estado indicado. */
export function validateTripRating(
  input: TripRatingInput,
  tripStatus: string | null | undefined,
): TripRatingValidation {
  const errors: TripRatingErrorCode[] = [];

  if (!isTripRatable(tripStatus)) {
    errors.push('trip_not_completed');
  }

  const stars = parseStars(input.stars);
  if (stars === null) {
    errors.push('invalid_stars');
  }

  const comment = normalizeComment(input.comment);
  if (comment !== null && [...comment].length > TRIP_RATING_COMMENT_MAX_LENGTH) {
    errors.push('comment_too_long');
  }

  if (errors.length > 0 || stars === null) {
    return { ok: false, errors };
  }

  return { ok: true, value: { stars, comment } };
}

/** Promedio de estrellas redondeado a un decimal; null si no hay evaluaciones. */
export function averageRating(stars: readonly number[]): number | null {
  const valid = stars.filter(
    (s) => Number.isInteger(s) && s >= TRIP_RATING_MIN_STARS && s <= TRIP_RATING_MAX_STARS,
  );
  if (valid.length === 0) return null;
  const sum = valid.reduce((acc, s) => acc + s, 0);
  return Math.round((sum / valid.length) * 10) / 10;
}