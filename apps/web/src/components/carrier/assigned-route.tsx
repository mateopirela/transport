import {
  adjustmentsWebCopy,
  assignedRouteTollSegments,
  formatDateTime,
  formatDistance,
  formatMoney,
  roadsCopy,
  tollClassLabels,
  tollsAmount,
  type AssignedRoute,
} from '@transport/shared';

import { PageSection } from '@/components/page-section';
import { Notice } from '@/components/ui/notice';
import { Pill } from '@/components/ui/pill';
import { Tag } from '@/components/ui/tag';
import { groupRow } from '@/components/ui/variants';

const t = adjustmentsWebCopy.route;

/** "Ruta obligatoria" next to the section's title (D31-E1): words, never only a colour. */
export function MandatoryRouteTag() {
  return <Tag tone="attention">{roadsCopy.mandatory}</Tag>;
}

/** "Cuota" or "Libre" of a segment, as a pill with its word. */
export function SegmentKindPill({ isToll }: { isToll: boolean }) {
  return <Pill tone={isToll ? 'pending' : undefined}>{roadsCopy.segmentKind(isToll)}</Pill>;
}

/**
 * The assigned route of a trip (T2, D31-E1): the corridor stored with the
 * trip when it was assigned, mandatory for its operator. Its kilometres and
 * tolls, whether the operator already confirmed it, and its segments in
 * travel order with "cuota" or "libre", the kilometres and the toll of each.
 * The Gerente and the Coordinador only read it: confirming is the
 * operator's, in the app (acknowledge_trip_route).
 */
export function AssignedRouteSection({
  id,
  route,
  started,
}: {
  id?: string;
  route: AssignedRoute | null;
  /** The trip already left: the confirmation no longer matters. */
  started: boolean;
}) {
  if (!route) {
    return (
      <PageSection id={id} title={roadsCopy.section}>
        <div className="space-y-1 border bg-cell px-4 py-3">
          <p className="text-headline text-text">{t.none}</p>
          <p className="text-subhead text-text-dim">{t.noneHint}</p>
        </div>
      </PageSection>
    );
  }
  const { toll, free } = assignedRouteTollSegments(route);
  return (
    <PageSection
      id={id}
      title={roadsCopy.section}
      description={roadsCopy.corridor(route.corridor.name)}
      action={<MandatoryRouteTag />}
    >
      {route.acknowledgedAt ? (
        <Notice tone="success">
          {roadsCopy.acknowledge.doneStaff(formatDateTime(route.acknowledgedAt))}
        </Notice>
      ) : (
        !started && <Notice tone="info">{roadsCopy.acknowledge.pendingStaff}</Notice>
      )}
      <div className="space-y-1 border bg-cell px-4 py-3" data-testid="assigned-route-summary">
        <p className="text-headline text-text tabular-nums">
          {t.total(formatDistance(route.distanceKm))} · {t.tolls(tollsAmount(route))}
        </p>
        <p className="text-footnote text-text-dim">
          {roadsCopy.segmentsSummary(toll, free)} ·{' '}
          {roadsCopy.tollClass(tollClassLabels[route.tollClass])}
        </p>
        {route.tollsMissing && (
          <p className="text-footnote text-text-dim">{roadsCopy.tollsMissing}</p>
        )}
        <p className="text-footnote text-text-dim">{roadsCopy.mandatoryHint}</p>
      </div>
      <ol className="overflow-hidden border bg-cell" data-testid="assigned-route-segments">
        {route.segments.map((s) => (
          <li key={s.id} className={`${groupRow} space-y-0.5 px-4 py-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-subhead font-semibold text-text">
                {s.name}
                {s.highway ? ` · ${s.highway}` : ''}
              </p>
              <SegmentKindPill isToll={s.isToll} />
            </div>
            <p className="text-footnote text-text-dim tabular-nums">
              {[
                t.segmentEnds(s.from.city, s.to.city),
                formatDistance(s.distanceKm),
                s.isToll
                  ? roadsCopy.segmentToll(
                      s.tollCents === null ? roadsCopy.noData : formatMoney(s.tollCents),
                    )
                  : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </li>
        ))}
      </ol>
    </PageSection>
  );
}
