import 'server-only';

import {
  MAX_RATING_COMPANIES,
  pageOffset,
  parseRatingOptions,
  parseRatingSummary,
  ratingQuestions,
  RATINGS_PAGE_SIZE,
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

/** A comment a client left about the viewer's company. */
export interface CompanyRatingComment {
  id: string;
  stars: number;
  comment: string;
  createdAt: string;
}

/** What clients think of the viewer's company (not the internal ratings). */
export interface CompanyRatingSummary {
  /** Null while no client has rated the company. */
  summary: RatingSummary | null;
  /** How many ratings each star count (1 to 5) has received. */
  distribution: Record<1 | 2 | 3 | 4 | 5, number>;
  /** The most recent comments, newest first. */
  comments: CompanyRatingComment[];
}

const STAR_VALUES = [1, 2, 3, 4, 5] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toCount(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function parseCompanyRatingSummary(data: unknown): CompanyRatingSummary {
  const root = isRecord(data) ? data : {};
  const ratings = toCount(root.ratings);
  const average = typeof root.average === 'number' ? root.average : null;

  const rawDistribution = isRecord(root.distribution) ? root.distribution : {};
  const distribution = {
    1: toCount(rawDistribution['1']),
    2: toCount(rawDistribution['2']),
    3: toCount(rawDistribution['3']),
    4: toCount(rawDistribution['4']),
    5: toCount(rawDistribution['5']),
  } satisfies Record<(typeof STAR_VALUES)[number], number>;

  const comments = (Array.isArray(root.recent) ? root.recent : []).flatMap(
    (item: unknown): CompanyRatingComment[] => {
      if (!isRecord(item)) return [];
      const { id, stars, comment, created_at: createdAt } = item;
      if (
        typeof id !== 'string' ||
        typeof stars !== 'number' ||
        typeof comment !== 'string' ||
        comment.trim() === '' ||
        typeof createdAt !== 'string'
      ) {
        return [];
      }
      return [{ id, stars, comment, createdAt }];
    },
  );

  return {
    summary: ratings > 0 ? parseRatingSummary(average, ratings) : null,
    distribution,
    comments,
  };
}

/**
 * The ratings clients gave the viewer's company: average, count, distribution
 * and recent comments (carrier_company_rating_summary). Apart from the internal
 * evaluations of the staff; Postgres limits it to the company's manager.
 */
export async function getCompanyRatingSummary(supabase: Supabase): Promise<CompanyRatingSummary> {
  const { data, error } = await supabase.rpc('carrier_company_rating_summary');
  if (error) throw new Error(`carrier_company_rating_summary failed: ${error.message}`);
  return parseCompanyRatingSummary(data);
}
