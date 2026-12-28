// Ratings at the end of a trip and the publishing pause of a carrier (N7,
// docs/plan-ola-n.md). Nothing here authorizes anything: Postgres does
// (trip_rating_options, rate_trip, the policy of trip_ratings,
// logistics_hold_carrier). These are the shapes and the pure parts the web
// and the app share.
import { z } from 'zod';

import { ratingsCopy } from './copy/ratings';
import { RATING_SUBJECTS, type RatingSubject, type TripStatus } from './enums';
import { optionalText, requiredText, uuidField } from './schemas/common';

export const MIN_STARS = 1;
export const MAX_STARS = 5;
export const STAR_VALUES = [1, 2, 3, 4, 5] as const;
export const MAX_RATING_COMMENT = 500;
export const MAX_HOLD_REASON = 500;

/** Rows per page of the ratings of a carrier, or of the internal ones. */
export const RATINGS_PAGE_SIZE = 20;

/** carrier_rating_summaries takes at most this many companies per call. */
export const MAX_RATING_COMPANIES = 200;

/** A trip can be rated once it was delivered; a cancelled one never is. */
export function isRateableTrip(status: TripStatus): boolean {
  return status === 'delivered' || status === 'closed';
}

/** One row of trip_rating_options: who the viewer rates, or already rated, in a trip. */
export interface RatingOption {
  subject: RatingSubject;
  subjectId: string;
  subjectName: string;
  canRate: boolean;
  /** The rating already given; null while there is none. */
  given: { stars: number; comment: string | null; at: string } | null;
}

/** The generated types say every column is always there; without a rating, three are null. */
export function parseRatingOptions(
  rows: readonly {
    subject: RatingSubject;
    subject_id: string;
    subject_name: string;
    can_rate: boolean;
    stars: number | null;
    comment: string | null;
    rated_at: string | null;
  }[],
): RatingOption[] {
  return rows.map((row) => ({
    subject: row.subject,
    subjectId: row.subject_id,
    subjectName: row.subject_name,
    canRate: row.can_rate,
    given:
      row.stars !== null && row.rated_at !== null
        ? { stars: row.stars, comment: row.comment, at: row.rated_at }
        : null,
  }));
}

/** The options of a trip as the forms ask them: one per kind, with its candidates. */
export interface RatingQuestion {
  subject: RatingSubject;
  options: RatingOption[];
}

/**
 * One question per kind, in the order of RATING_SUBJECTS. Only what can be
 * rated or already was: a client account without `trips.manage` gets none
 * until somebody of its company rates.
 */
export function ratingQuestions(options: readonly RatingOption[]): RatingQuestion[] {
  return RATING_SUBJECTS.flatMap((subject) => {
    const own = options.filter((o) => o.subject === subject && (o.canRate || o.given !== null));
    return own.length > 0 ? [{ subject, options: own }] : [];
  });
}

/** The stars of a company or a person: the average, to one decimal, and how many ratings. */
export interface RatingSummary {
  average: number;
  count: number;
}

/** A summary out of an RPC, or null without ratings (or with an unexpected value). */
export function parseRatingSummary(
  average: number | string | null | undefined,
  count: number | null | undefined,
): RatingSummary | null {
  const value = average === null || average === undefined ? NaN : Number(average);
  if (!count || !Number.isFinite(value) || value < MIN_STARS || value > MAX_STARS) return null;
  return { average: value, count };
}

/** The clients' rating of the viewer's own carrier (Q3): only its Gerente reads it. */
export interface CompanyRating {
  /** What the clients see too; null while nobody rated it. */
  summary: RatingSummary | null;
  /** How many ratings company_ratings returns, over all its pages. */
  shared: number;
  /** Those that only count in the average: their authors were not told that the Gerente reads them. */
  notShown: number;
}

/** The single row of company_rating_summary. */
export function parseCompanyRating(
  rows: readonly { average: number | null; ratings: number; shared: number }[],
): CompanyRating {
  const row = rows[0];
  const shared = row?.shared ?? 0;
  return {
    summary: parseRatingSummary(row?.average, row?.ratings),
    shared,
    notShown: Math.max((row?.ratings ?? 0) - shared, 0),
  };
}

/** One row of company_ratings: what a client said, without who or on which trip. */
export interface ClientRating {
  /** First day of its month, "YYYY-MM-01". */
  month: string;
  stars: number;
  comment: string | null;
}

/** The filter of "Evaluaciones" from an untrusted query parameter; anything else is all. */
export function parseRatingPerson(value: string | string[] | undefined): string | null {
  const parsed = uuidField.safeParse(Array.isArray(value) ? value[0] : value);
  return parsed.success ? parsed.data : null;
}

const e = ratingsCopy.errors;

/** What rate_trip takes. The stars come as text from a web form. */
export const rateTripSchema = z.object({
  tripId: uuidField,
  subject: z.enum(RATING_SUBJECTS, { error: e.generic }),
  subjectId: z.guid({ error: e.choosePerson }),
  stars: z.coerce
    .number({ error: e.chooseStars })
    .int({ error: e.chooseStars })
    .min(MIN_STARS, { error: e.chooseStars })
    .max(MAX_STARS, { error: e.chooseStars }),
  comment: optionalText(MAX_RATING_COMMENT),
  /**
   * Sent by the form that tells the client that the Gerente of the carrier
   * reads the rating (Q3). A form without it, like one opened before that
   * text, keeps the comment between the client and Logística.
   */
  sharedWithCarrier: z
    .string()
    .optional()
    .transform((value) => value === 'true'),
});
export type RateTripInput = z.output<typeof rateTripSchema>;

export const holdCarrierSchema = z.object({
  companyId: uuidField,
  reason: requiredText(MAX_HOLD_REASON).min(3, { error: ratingsCopy.hold.errors.reason }),
});

export const releaseCarrierSchema = z.object({
  companyId: uuidField,
  reason: optionalText(MAX_HOLD_REASON),
});

/** When a carrier stops getting new loads by itself (Z1): below the average, with enough ratings. */
export interface HoldPolicy {
  minAverage: number;
  minRatings: number;
}

const p = ratingsCopy.hold.policy.errors;

/** The two numbers of the principal, as typed: "3", "3.5" or "3,5" stars. */
export const holdPolicySchema = z.object({
  minAverage: z
    .string({ error: p.average })
    .trim()
    .regex(/^(?:[1-4](?:[.,]\d)?|5(?:[.,]0)?)$/u, { error: p.average })
    .transform((value) => Number(value.replace(',', '.'))),
  minRatings: z
    .string({ error: p.ratings })
    .trim()
    .regex(/^(?:[1-9]\d?|100)$/u, { error: p.ratings })
    .transform(Number),
});

interface RpcError {
  code?: string | null;
  details?: string | null;
}

/** Spanish message for an error of rate_trip (never the database text). */
export function ratingErrorText(error: RpcError | null | undefined): string {
  if (error?.details === 'rating_already_given') return e.alreadyRated;
  if (error?.details === 'rating_trip_not_finished') return e.notFinished;
  if (error?.code === '42501') return e.notAllowed;
  return e.generic;
}

/** Spanish message for an error of logistics_hold_carrier or logistics_release_carrier. */
export function carrierHoldErrorText(error: RpcError | null | undefined): string {
  const h = ratingsCopy.hold.errors;
  if (error?.details === 'carrier_already_held') return h.alreadyHeld;
  if (error?.details === 'carrier_not_held') return h.notHeld;
  if (error?.code === '42501') return h.notAllowed;
  return h.generic;
}

/** Spanish message for an error of set_logistics_hold_policy. */
export function holdPolicyErrorText(error: RpcError | null | undefined): string {
  return error?.code === '42501' ? p.notAllowed : p.generic;
}
