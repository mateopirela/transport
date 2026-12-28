import {
  formatDate,
  formatDateTime,
  ratingsCopy,
  RATINGS_PAGE_SIZE,
  tripFolio,
  type HoldPolicy,
  type PageOf,
  type RatingSummary,
} from '@transport/shared';
import Link from 'next/link';

import { Pager } from '@/components/pager';
import { RatingBadge, Stars } from '@/components/ratings/stars';
import { Panel } from '@/components/ui/panel';
import { Pill } from '@/components/ui/pill';
import { groupRow } from '@/components/ui/variants';
import type { PublishingHold } from '@/lib/logistics/publishing-holds';
import type { TripRating } from '@/lib/ratings/queries';
import { cn } from '@/lib/utils';

import { PublishingHoldForm } from './publishing-hold-form';

const c = ratingsCopy.logistics;
const h = ratingsCopy.hold;

/**
 * How the clients rate a carrier (N7), with their comments, and next to it
 * whether it gets new loads: Logística stops or resumes that by hand, with a
 * reason that stays in the history, and a low average stops it by itself (Z1).
 */
export function CarrierStanding({
  companyId,
  summary,
  ratings,
  page,
  pageHref,
  holds,
  canHold,
  policy,
  policyHref,
}: {
  companyId: string;
  summary: RatingSummary | null;
  /** Null when the account may not read the comments (`directory.view`). */
  ratings: PageOf<TripRating> | null;
  page: number;
  pageHref: (page: number) => string;
  holds: readonly PublishingHold[];
  canHold: boolean;
  /** When it stops by itself; null when it could not be read. */
  policy: HoldPolicy | null;
  /** Where the principal changes it; null for anyone else. */
  policyHref: string | null;
}) {
  const held = holds.some((hold) => hold.liftedAt === null);
  return (
    <div
      id="evaluaciones"
      className="grid scroll-mt-24 gap-6 xl:grid-cols-2 xl:items-start"
      data-testid="carrier-standing"
    >
      <Panel title={c.title} action={<RatingBadge summary={summary} />}>
        {!ratings ? null : ratings.items.length === 0 ? (
          <p className="p-5 text-subhead text-text-dim">{c.empty}</p>
        ) : (
          <ul>
            {ratings.items.map((rating) => (
              <li key={rating.id} className={cn(groupRow, 'space-y-1 px-5 py-3')}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Stars value={rating.stars} />
                  <span className="text-meta text-text-dim">
                    {ratingsCopy.staff.trip(tripFolio(rating.tripId) ?? '')} ·{' '}
                    {formatDate(rating.createdAt)}
                  </span>
                </div>
                {rating.comment && (
                  <p className="text-subhead wrap-anywhere whitespace-pre-line text-text">
                    {rating.comment}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
        {ratings && (
          <div className="border-t p-3 empty:hidden">
            <Pager
              page={page}
              pageSize={RATINGS_PAGE_SIZE}
              shown={ratings.items.length}
              total={ratings.total}
              href={pageHref}
            />
          </div>
        )}
        <p className="border-t px-5 py-3 text-footnote text-text-dim">{c.note}</p>
      </Panel>

      <Panel title={h.title} count={held ? <Pill tone="problem">{h.mark}</Pill> : undefined}>
        <div className="space-y-4 p-5">
          <div className="space-y-1">
            <p className="text-subhead font-semibold text-text">{held ? h.held : h.active}</p>
            <p className="text-subhead text-text-dim">{h.help}</p>
            {policy && (
              <p className="text-subhead text-text-dim">
                {h.rule(policy.minAverage, policy.minRatings)}{' '}
                {policyHref && (
                  <Link
                    href={policyHref}
                    className="text-accent-text underline-offset-4 hover:underline"
                  >
                    {h.ruleChange}
                  </Link>
                )}
              </p>
            )}
          </div>
          {canHold && <PublishingHoldForm companyId={companyId} held={held} />}
        </div>
        {holds.length > 0 && (
          <div className="border-t">
            <h3 className="px-5 pt-4 text-label text-text-dim">{h.history}</h3>
            <ul>
              {holds.map((hold) => (
                <li key={hold.id} className={cn(groupRow, 'space-y-1 px-5 py-3 text-subhead')}>
                  <p className="wrap-anywhere text-text">
                    {hold.byRating
                      ? h.byRating(
                          hold.byRating.average,
                          hold.byRating.count,
                          hold.byRating.minAverage,
                        )
                      : hold.reason}
                  </p>
                  <p className="text-meta text-text-dim">
                    {hold.byRating
                      ? h.stoppedByRating(formatDateTime(hold.createdAt))
                      : h.stoppedBy(
                          hold.createdByName ?? h.someone,
                          formatDateTime(hold.createdAt),
                        )}
                  </p>
                  {hold.liftedAt && (
                    <p className="text-meta wrap-anywhere text-text-dim">
                      {h.resumedBy(hold.liftedByName ?? h.someone, formatDateTime(hold.liftedAt))}
                      {hold.liftReason && `: ${hold.liftReason}`}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Panel>
    </div>
  );
}
