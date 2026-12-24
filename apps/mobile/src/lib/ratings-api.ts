import {
  mobileErrorCopy,
  parseRatingOptions,
  parseRatingSummary,
  ratingErrorText,
  ratingQuestions,
  ratingsCopy,
  RATINGS_PAGE_SIZE,
  type RateTripInput,
  type RatingQuestion,
  type RatingSummary,
} from '@transport/shared';

import { toErrorKey } from './errors';
import type { Supabase } from './supabase';

// Ratings at the end of a trip (N7). Postgres decides who rates and who reads
// each one: trip_rating_options, rate_trip and the policy of trip_ratings.

/**
 * What the viewer rates in a trip, or already rated. An extra of the trip's
 * screen: if it cannot be read, the screen goes on without it.
 */
export async function loadRatingQuestions(
  client: Supabase,
  tripId: string,
): Promise<RatingQuestion[]> {
  const { data, error } = await client.rpc('trip_rating_options', { p_trip_id: tripId });
  return error ? [] : ratingQuestions(parseRatingOptions(data));
}

export async function rateTrip(client: Supabase, input: RateTripInput): Promise<void> {
  const { error } = await client.rpc('rate_trip', {
    p_trip_id: input.tripId,
    p_subject: input.subject,
    p_subject_id: input.subjectId,
    p_stars: input.stars,
    p_comment: input.comment,
  });
  if (error) throw error;
}

/** A coordinator or an operator with their stars (null: nobody rated them yet). */
export interface StaffRating {
  subject: 'coordinator' | 'operator';
  id: string;
  name: string;
  summary: RatingSummary | null;
}

export interface TripRating {
  id: string;
  tripId: string;
  personId: string | null;
  stars: number;
  comment: string | null;
  createdAt: string;
}

export interface StaffRatings {
  people: StaffRating[];
  latest: TripRating[];
  /** There are older ratings than the ones read. */
  more: boolean;
}

/**
 * The internal ratings the viewer reads: the Gerente, everyone's; a
 * Coordinador, their own and their operators'; an operator, their own. The
 * newest `pages` pages of them.
 */
export async function loadStaffRatings(client: Supabase, pages = 1): Promise<StaffRatings> {
  const size = pages * RATINGS_PAGE_SIZE;
  const [people, latest] = await Promise.all([
    client.rpc('staff_rating_summaries'),
    client
      .from('trip_ratings')
      .select('id, trip_id, coordinator_id, operator_id, stars, comment, created_at')
      .in('subject', ['coordinator', 'operator'])
      .order('created_at', { ascending: false })
      .order('id')
      // One more than shown, to know whether there are older ones.
      .range(0, size),
  ]);
  if (people.error) throw people.error;
  if (latest.error) throw latest.error;
  return {
    people: people.data.flatMap((row) =>
      row.subject === 'carrier'
        ? []
        : [
            {
              subject: row.subject,
              id: row.subject_id,
              name: row.subject_name,
              summary: parseRatingSummary(row.average, row.ratings),
            },
          ],
    ),
    latest: latest.data.slice(0, size).map((row) => ({
      id: row.id,
      tripId: row.trip_id,
      personId: row.coordinator_id ?? row.operator_id,
      stars: row.stars,
      comment: row.comment,
      createdAt: row.created_at,
    })),
    more: latest.data.length > size,
  };
}

/** A rating the company received from a client, with its comment. */
export interface CompanyRatingComment {
  id: string;
  tripId: string;
  stars: number;
  comment: string | null;
  createdAt: string;
}

/** What clients think of the company (internal ratings are not included). */
export interface CompanyRatingSummary {
  /** null when no client has rated the company yet. */
  average: number | null;
  count: number;
  /** Ratings per star count: index 0 is 1 star, index 4 is 5 stars. */
  distribution: number[];
  /** The most recent ratings with their comments, newest first. */
  comments: CompanyRatingComment[];
}

const EMPTY_COMPANY_RATING: CompanyRatingSummary = {
  average: null,
  count: 0,
  distribution: [0, 0, 0, 0, 0],
  comments: [],
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asCount(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function parseCompanyRatingSummary(data: unknown): CompanyRatingSummary {
  const row = asRecord(Array.isArray(data) ? data[0] : data);
  if (!row) return EMPTY_COMPANY_RATING;
  const count = asCount(row.count);
  if (count === 0) return EMPTY_COMPANY_RATING;

  const average = Number(row.average);
  const rawDistribution = asRecord(row.distribution);
  const distribution = [1, 2, 3, 4, 5].map((stars) => asCount(rawDistribution?.[String(stars)]));
  const comments = (Array.isArray(row.recent) ? row.recent : []).flatMap(
    (item: unknown, index: number): CompanyRatingComment[] => {
      const entry = asRecord(item);
      if (!entry) return [];
      const stars = Number(entry.stars);
      if (!Number.isInteger(stars) || stars < 1 || stars > 5) return [];
      return [
        {
          id: typeof entry.id === 'string' ? entry.id : String(index),
          tripId: typeof entry.trip_id === 'string' ? entry.trip_id : '',
          stars,
          comment: typeof entry.comment === 'string' && entry.comment !== '' ? entry.comment : null,
          createdAt: typeof entry.created_at === 'string' ? entry.created_at : '',
        },
      ];
    },
  );

  return {
    average: Number.isFinite(average) ? average : null,
    count,
    distribution,
    comments,
  };
}

/**
 * The ratings the viewer's company received from clients: average, count,
 * distribution and the latest comments. Postgres only answers the Gerente of
 * the company (carrier_company_rating_summary).
 */
export async function loadCompanyRatingSummary(client: Supabase): Promise<CompanyRatingSummary> {
  const { data, error } = await client.rpc('carrier_company_rating_summary');
  if (error) throw error;
  return parseCompanyRatingSummary(data);
}

/** Spanish message for an error of rate_trip, never the server's text. */
export function ratingErrorMessage(error: unknown): string {
  const known = ratingErrorText(
    typeof error === 'object' && error !== null
      ? (error as { code?: string; details?: string })
      : null,
  );
  if (known !== ratingsCopy.errors.generic) return known;
  const key = toErrorKey(error);
  return key === 'unknown' ? known : mobileErrorCopy[key];
}
