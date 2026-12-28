import {
  mobileErrorCopy,
  pageOffset,
  parseCompanyRating,
  parseRatingOptions,
  parseRatingSummary,
  ratingErrorText,
  ratingQuestions,
  ratingsCopy,
  RATINGS_PAGE_SIZE,
  type ClientRating,
  type CompanyRating,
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

/** The clients' rating of the viewer's own company, with the newest of what they said. */
export interface CompanyRatings extends CompanyRating {
  latest: ClientRating[];
  /** There are older ratings than the ones read. */
  more: boolean;
}

/**
 * What the clients say of the viewer's own company (Q3): the newest `pages`
 * pages. Only for the Gerente: Postgres refuses anyone else.
 */
export async function loadCompanyRatings(client: Supabase, pages = 1): Promise<CompanyRatings> {
  const [rating, lists] = await Promise.all([
    client.rpc('company_rating_summary'),
    Promise.all(
      Array.from({ length: pages }, (_, i) =>
        client.rpc('company_ratings', {
          p_limit: RATINGS_PAGE_SIZE,
          p_offset: pageOffset(i + 1, RATINGS_PAGE_SIZE),
        }),
      ),
    ),
  ]);
  if (rating.error) throw rating.error;
  const latest = lists.flatMap((list) => {
    if (list.error) throw list.error;
    return list.data;
  });
  const company = parseCompanyRating(rating.data);
  return { ...company, latest, more: company.shared > latest.length };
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
