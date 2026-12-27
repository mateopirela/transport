import 'server-only';

import {
  MAX_RATING_COMPANIES,
  pageOffset,
  parseCompanyRating,
  parseRatingOptions,
  parseRatingSummary,
  ratingQuestions,
  RATINGS_PAGE_SIZE,
  type ClientRating,
  type CompanyRating,
  type PageOf,
  type RatingQuestion,
  type RatingSubject,
  type RatingSummary,
} from '@transport/shared';

import type { Supabase } from '../viewer';

// Reads of the ratings (N7). Postgres decides who reads what: the policy of
// trip_ratings and the RPCs. The stars next to a name and the forms of a trip
// are an extra of screens that work without them, so a failed read there
// leaves them out (and is logged); the screens about ratings fail instead.

/** What the viewer rates in a trip, or already rated; empty until it is delivered. */
export async function getRatingQuestions(
  supabase: Supabase,
  tripId: string,
): Promise<RatingQuestion[]> {
  const { data, error } = await supabase.rpc('trip_rating_options', { p_trip_id: tripId });
  if (error) {
    console.error('trip_rating_options failed:', error.code);
    return [];
  }
  return ratingQuestions(parseRatingOptions(data));
}

/** The stars of some carriers, by company id; one without ratings is missing. */
export async function getCarrierRatings(
  supabase: Supabase,
  companyIds: readonly string[],
): Promise<Map<string, RatingSummary>> {
  const ids = [...new Set(companyIds)].slice(0, MAX_RATING_COMPANIES);
  if (ids.length === 0) return new Map();
  const { data, error } = await supabase.rpc('carrier_rating_summaries', { p_company_ids: ids });
  if (error) {
    console.error('carrier_rating_summaries failed:', error.code);
    return new Map();
  }
  return new Map(
    data.flatMap((row) => {
      const summary = parseRatingSummary(row.average, row.ratings);
      return summary ? [[row.company_id, summary] as const] : [];
    }),
  );
}

/** One rated trip, as the lists show it. */
export interface TripRating {
  id: string;
  tripId: string;
  subject: RatingSubject;
  /** The coordinator or the operator; null for a carrier. */
  personId: string | null;
  stars: number;
  comment: string | null;
  createdAt: string;
}

/**
 * One page of the ratings the viewer reads, newest first: those of a carrier
 * (Logística) or the internal ones of the viewer's company, of everyone or of
 * one person. The policy of trip_ratings narrows both.
 */
export async function listTripRatings(
  supabase: Supabase,
  scope: { carrierId: string } | { personId: string | null },
  page: number,
): Promise<PageOf<TripRating>> {
  let query = supabase
    .from('trip_ratings')
    .select('id, trip_id, subject, coordinator_id, operator_id, stars, comment, created_at', {
      count: 'exact',
    });
  if ('carrierId' in scope) {
    query = query.eq('subject', 'carrier').eq('carrier_company_id', scope.carrierId);
  } else {
    query = query.in('subject', ['coordinator', 'operator']);
    if (scope.personId) {
      query = query.or(`coordinator_id.eq.${scope.personId},operator_id.eq.${scope.personId}`);
    }
  }
  const from = pageOffset(page, RATINGS_PAGE_SIZE);
  const { data, error, count } = await query
    .order('created_at', { ascending: false })
    .order('id')
    .range(from, from + RATINGS_PAGE_SIZE - 1);
  // A page past the last one: the pager offers the way back.
  if (error?.code === 'PGRST103') return { items: [], total: 0 };
  if (error) throw new Error(`Trip ratings query failed: ${error.message}`);
  return {
    items: data.map((row) => ({
      id: row.id,
      tripId: row.trip_id,
      subject: row.subject,
      personId: row.coordinator_id ?? row.operator_id,
      stars: row.stars,
      comment: row.comment,
      createdAt: row.created_at,
    })),
    total: count ?? 0,
  };
}

/** A coordinator or an operator with their stars (null: nobody rated them yet). */
export interface StaffRating {
  subject: 'coordinator' | 'operator';
  id: string;
  name: string;
  summary: RatingSummary | null;
}

/** The people whose internal ratings the viewer reads (staff_rating_summaries). */
export async function listStaffRatings(supabase: Supabase): Promise<StaffRating[]> {
  const { data, error } = await supabase.rpc('staff_rating_summaries');
  if (error) throw new Error(`staff_rating_summaries failed: ${error.message}`);
  return data.flatMap((row) =>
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
  );
}

/** The clients' rating of the viewer's own company, with one page of what they said. */
export interface CompanyRatings extends CompanyRating {
  items: ClientRating[];
}

/**
 * What the clients say of the viewer's own company (Q3), newest month first.
 * Only for the Gerente: Postgres refuses anyone else, so ask with a Gerente.
 */
export async function getCompanyRatings(supabase: Supabase, page: number): Promise<CompanyRatings> {
  const [rating, items] = await Promise.all([
    supabase.rpc('company_rating_summary'),
    supabase.rpc('company_ratings', {
      p_limit: RATINGS_PAGE_SIZE,
      p_offset: pageOffset(page, RATINGS_PAGE_SIZE),
    }),
  ]);
  if (rating.error) throw new Error(`company_rating_summary failed: ${rating.error.message}`);
  if (items.error) throw new Error(`company_ratings failed: ${items.error.message}`);
  return { ...parseCompanyRating(rating.data), items: items.data };
}
