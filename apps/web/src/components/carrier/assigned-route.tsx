import {
  adjustmentsWebCopy,
  assignedRouteTollSegments,
  formatDateTime,
  formatDistance,
  formatMoney,
  formatTime,
  isRouteAvailable,
  isTruckRoute,
  riskWarningText,
  roadsCopy,
  tollClassLabels,
  tollsAmount,
  type AssignedRoute,
  type RiskWarning,
} from '@transport/shared';
import { TriangleAlert } from 'lucide-react';

import { PageSection } from '@/components/page-section';
import { Notice } from '@/components/ui/notice';
import { Pill } from '@/components/ui/pill';
import { Tag } from '@/components/ui/tag';
import { groupRow } from '@/components/ui/variants';

import { TruckRouteDetails, TruckRouteTag, UncheckedRouteNotice } from './truck-route';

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
 * The unsafe stretches of a route at the hour the truck passes (H4), or the
 * line that says there are none: the same before and after the assignment.
 */
export function RouteWarnings({ warnings }: { warnings: readonly RiskWarning[] }) {
  if (warnings.length === 0) {
    return <p className="text-subhead text-text-dim">{roadsCopy.noRisks}</p>;
  }
  return (
    <ul className="space-y-2" data-testid="route-warnings">
      {warnings.map((w) => (
        <li
          key={`${w.segmentId}-${w.fromHour}-${w.level}`}
          className="flex gap-2 bg-amber px-4 py-3 text-subhead text-amber-ink"
        >
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            {riskWarningText(w)} · {roadsCopy.segmentPass(formatTime(w.passAt))}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The assigned route of a trip (T2, D31-E1): the corridor stored with the
 * trip when it was assigned, mandatory for its operator. Its kilometres and
 * tolls, whether the operator already confirmed it, and its segments in
 * travel order with "cuota" or "libre", the kilometres and the toll of each.
 * It says whether its trace was drawn for the truck (W5, D31-E3) or does not
 * consider its restrictions.
 * The Gerente and the Coordinador only read it: confirming is the
 * operator's, in the app (acknowledge_trip_route). Without a corridor (X8)
 * there are no segments to list, and until its road is drawn it says only that
 * it is not available.
 */
export function AssignedRouteSection({
  id,
  route,
  started,
  warnings = null,
}: {
  id?: string;
  route: AssignedRoute | null;
  /** The trip already left: the confirmation no longer matters. */
  started: boolean;
  /** Unsafe stretches of the route at the hour of passage; null once the trip ended. */
  warnings?: readonly RiskWarning[] | null;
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
  if (!isRouteAvailable(route)) {
    return (
      <PageSection id={id} title={roadsCopy.section}>
        <div className="space-y-1 border bg-cell px-4 py-3" data-testid="assigned-route-pending">
          <p className="text-headline text-text">{roadsCopy.pending.title}</p>
          <p className="text-subhead text-text-dim">
            {started ? roadsCopy.pending.started : roadsCopy.pending.staff}
          </p>
        </div>
      </PageSection>
    );
  }
  const { toll, free } = assignedRouteTollSegments(route);
  return (
    <PageSection
      id={id}
      title={roadsCopy.section}
      description={route.direct ? route.corridor.name : roadsCopy.corridor(route.corridor.name)}
      action={
        <span className="flex flex-wrap items-center gap-2">
          <TruckRouteTag route={route} />
          <MandatoryRouteTag />
        </span>
      }
    >
      {route.acknowledgedAt ? (
        <Notice tone="success">
          {roadsCopy.acknowledge.doneStaff(formatDateTime(route.acknowledgedAt))}
        </Notice>
      ) : (
        !started && <Notice tone="info">{roadsCopy.acknowledge.pendingStaff}</Notice>
      )}
      {!isTruckRoute(route) && <UncheckedRouteNotice />}
      <div className="space-y-1 border bg-cell px-4 py-3" data-testid="assigned-route-summary">
        <p className="text-headline text-text tabular-nums">
          {t.total(formatDistance(route.distanceKm))} · {t.tolls(tollsAmount(route))}
        </p>
        <p className="text-footnote text-text-dim">
          {route.direct ? '' : `${roadsCopy.segmentsSummary(toll, free)} · `}
          {roadsCopy.tollClass(tollClassLabels[route.tollClass])}
        </p>
        {route.tollsMissing && !route.direct && (
          <p className="text-footnote text-text-dim">{roadsCopy.tollsMissing}</p>
        )}
        <TruckRouteDetails route={route} />
        <p className="text-footnote font-semibold text-text" data-testid="route-suggested-legend">
          {roadsCopy.suggestedByLogistics}
        </p>
        <p className="text-footnote text-text-dim">{roadsCopy.mandatoryHint}</p>
      </div>
      {warnings && !route.direct && <RouteWarnings warnings={warnings} />}
      {!route.direct && (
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
      )}
    </PageSection>
  );
}
