import {
  ROUTE_DEVIATIONS_SECTION_ID,
  routeDeviationCopy,
  type RouteDeviation,
  type RoutePathSource,
} from '@transport/shared';
import { CircleAlert } from 'lucide-react';

import { PageSection } from '@/components/page-section';
import { Cell } from '@/components/ui/cell';
import { Empty } from '@/components/ui/empty';
import { Pill } from '@/components/ui/pill';

const c = routeDeviationCopy;

/**
 * "Fuera de ruta" (T5, D31-E2): the warning over a trip while its truck is
 * off the assigned route, with how far and since when. In the accent edge of
 * an attention notice with its icon and its words (never the colour alone),
 * and a status, so it is read out when it appears on refresh.
 */
export function RouteDeviationNotice({
  deviation,
  className,
}: {
  deviation: RouteDeviation;
  className?: string;
}) {
  return (
    <div
      role="status"
      data-testid="route-deviation-notice"
      className={`flex gap-2.5 border border-accent bg-cell px-4 py-3 text-subhead text-text ${className ?? ''}`}
    >
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-accent-text" />
      <span className="min-w-0 flex-1">
        <strong className="block font-semibold">{c.offRoute}</strong>
        {c.offRouteBody(deviation.lastDistanceKm, deviation.startedAt)}
      </span>
    </div>
  );
}

/** The pill of an episode: still on, back on the route, or closed with the trip. */
function statusPill(deviation: RouteDeviation) {
  if (deviation.endedAt === null) return <Pill tone="attention">{c.status.ongoing}</Pill>;
  return deviation.endReason === 'trip_ended' ? (
    <Pill tone="inactive">{c.status.tripEnded}</Pill>
  ) : (
    <Pill tone="done">{c.status.resumed}</Pill>
  );
}

/**
 * "Desvíos de la ruta" of a trip (T5): every episode off the assigned route,
 * the latest first, with when it started, when it ended (or that it goes
 * on) and how far the truck went. The line under the title says what counts
 * as a deviation for this trip's trace.
 */
export function RouteDeviationsSection({
  deviations,
  thresholdKm,
  pathSource,
}: {
  deviations: readonly RouteDeviation[];
  thresholdKm: number;
  pathSource: RoutePathSource;
}) {
  return (
    <PageSection
      id={ROUTE_DEVIATIONS_SECTION_ID}
      title={c.section}
      description={c.description(thresholdKm, pathSource)}
    >
      {deviations.length === 0 ? (
        <Empty title={c.empty} description={c.emptyHint} />
      ) : (
        <ul className="overflow-hidden border bg-cell" aria-label={c.section}>
          {deviations.map((d) => (
            <li key={d.id}>
              <Cell
                title={c.title(d)}
                subtitle={`${d.endedAt === null ? c.ongoing : c.ended(d)} · ${c.farthest(d.maxDistanceKm)}`}
                trailing={statusPill(d)}
              />
            </li>
          ))}
        </ul>
      )}
    </PageSection>
  );
}
