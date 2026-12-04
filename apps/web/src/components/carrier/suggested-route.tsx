import {
  dwellCopy,
  formatDistance,
  formatMoney,
  formatTime,
  riskWarningText,
  roadsCopy,
  tollClassLabels,
  tollsText,
  type DwellEstimate,
  type RoadSuggestion,
} from '@transport/shared';
import { TriangleAlert } from 'lucide-react';

import { PageSection } from '@/components/page-section';
import { Notice } from '@/components/ui/notice';
import { Pill } from '@/components/ui/pill';

import { MandatoryRouteTag, SegmentKindPill } from './assigned-route';
import { groupRow } from '@/components/ui/variants';

/**
 * "Ruta asignada" of a load (H4, D31; mandatory since D31-E1): the corridor
 * of the road catalog its trip is assigned, the estimated tolls for the
 * unit's class with their source and date, the warnings of unsafe segments
 * at the hour the truck passes, and the segments in order, each one "cuota"
 * or "libre" with its kilometres. The map of the same route is the section
 * above (RouteMap). Without a corridor for the pair it says so. H5: the
 * typical waiting and loading time at the pickup, when known.
 */
export function SuggestedRoute({
  road,
  estimateFor,
  pickupDwell,
  assigned = false,
}: {
  road: RoadSuggestion;
  /** Which truck the tolls were estimated for (roadsCopy.estimateFor). */
  estimateFor: string;
  pickupDwell?: DwellEstimate | null;
  /** The load already has a trip of the company: the route is no longer "to be assigned". */
  assigned?: boolean;
}) {
  const dwell = pickupDwell ? (
    <p className="text-subhead text-text-dim tabular-nums">{dwellCopy.pickup(pickupDwell)}</p>
  ) : null;
  if (road.source === 'none') {
    return (
      <PageSection title={roadsCopy.section}>
        <div className="space-y-1 border bg-cell px-4 py-3">
          <p className="text-headline text-text">{roadsCopy.none}</p>
          <p className="text-subhead text-text-dim">{roadsCopy.noneHint}</p>
        </div>
        {dwell}
      </PageSection>
    );
  }
  const tollSegments = road.segments.filter((s) => s.isToll).length;
  return (
    <PageSection
      title={roadsCopy.section}
      description={roadsCopy.corridor(road.corridor.name)}
      action={<MandatoryRouteTag />}
    >
      <p className="text-subhead text-text-dim">
        {roadsCopy.mandatoryHint}
        {!assigned && ` ${roadsCopy.beforeAssignment}`}
      </p>
      {road.usesAvoided && <Notice tone="info">{roadsCopy.usesAvoided}</Notice>}
      <div className="space-y-1 border bg-cell px-4 py-3">
        <p className="text-headline text-text tabular-nums">{tollsText(road)}</p>
        <p className="text-footnote text-text-dim">
          {roadsCopy.tollClass(tollClassLabels[road.tollClass])} ·{' '}
          {roadsCopy.distance(formatDistance(road.distanceKm))}
        </p>
        <p className="text-footnote text-text-dim">
          {roadsCopy.segmentsSummary(tollSegments, road.segments.length - tollSegments)}
        </p>
        {road.tollSources.map((s) => (
          <p
            key={`${s.source}|${s.validFrom}|${s.dataStatus}`}
            className="text-footnote text-text-dim"
          >
            {roadsCopy.source(s.dataStatus, s.source, s.validFrom)}
          </p>
        ))}
        <p className="text-footnote text-text-dim">{estimateFor}</p>
        {road.tollsMissing && (
          <p className="text-footnote text-text-dim">{roadsCopy.tollsMissing}</p>
        )}
      </div>
      {dwell}

      {road.warnings.length > 0 ? (
        <ul className="space-y-2">
          {road.warnings.map((w) => (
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
      ) : (
        <p className="text-subhead text-text-dim">{roadsCopy.noRisks}</p>
      )}

      <ol className="overflow-hidden border bg-cell" data-testid="assigned-route-segments">
        {road.segments.map((s) => (
          <li key={s.id} className={`${groupRow} space-y-0.5 px-4 py-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-subhead font-semibold text-text">
                {s.name}
                {s.highway ? ` · ${s.highway}` : ''}
              </p>
              <span className="flex flex-wrap items-center gap-2">
                {s.preference && (
                  <Pill tone={s.preference === 'avoid' ? 'pending' : 'done'}>
                    {s.preference === 'avoid' ? roadsCopy.avoided : roadsCopy.preferred}
                  </Pill>
                )}
                <SegmentKindPill isToll={s.isToll} />
              </span>
            </div>
            <p className="text-footnote text-text-dim tabular-nums">
              {[
                formatDistance(s.distanceKm),
                roadsCopy.segmentPass(formatTime(s.enterAt)),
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
