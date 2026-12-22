import {
  isTruckPathProvider,
  isTruckRoute,
  roadsCopy,
  type AssignedRoute,
} from '@transport/shared';
import { ExternalLink } from 'lucide-react';

import { textLink } from '@/components/page-section';
import { Notice } from '@/components/ui/notice';
import { Tag } from '@/components/ui/tag';

const t = roadsCopy.truck;

type Traced = Pick<AssignedRoute, 'path'>;

/** "Ruta para camión", only for a trace drawn for the trip's truck (W5, D31-E3). */
export function TruckRouteTag({ route }: { route: Traced }) {
  return isTruckRoute(route) ? <Tag>{t.label}</Tag> : null;
}

/** The warning of any other trace: it does not consider the restrictions of a truck. */
export function UncheckedRouteNotice() {
  return <Notice tone="attention">{t.unchecked}</Notice>;
}

/** What a truck's trace took into account, and the tolls its provider counted for its axles. */
export function TruckRouteDetails({ route }: { route: Traced }) {
  if (!isTruckRoute(route)) return null;
  const tolls = route.path?.tolls;
  const provider = route.path?.provider;
  return (
    <>
      {tolls && isTruckPathProvider(provider) && (
        <p className="text-footnote text-text-dim tabular-nums">
          {t.tolls(tolls.cents, tolls.at, provider)}
        </p>
      )}
      <p className="text-footnote text-text-dim">
        {route.path?.measured ? t.profileMeasured : t.profile}
      </p>
    </>
  );
}

/** "Ruta sugerida por Logística" (N5): under every map of the carrier that draws the platform's route. */
export function RouteLegend() {
  const { title, hint } = roadsCopy.legend;
  return (
    <p className="text-footnote text-text-dim" data-testid="route-legend">
      <span className="font-semibold text-text">{title}</span>. {hint}
    </p>
  );
}

/**
 * The legend of the route, and "Abrir en Google Maps" (through the points of the corridor) and "Abrir en
 * Waze" (straight to the delivery: it takes no points), with the warning that
 * neither considers the restrictions of a truck.
 */
export function NavigationLinks({
  directionsHref,
  wazeHref,
}: {
  directionsHref: string;
  wazeHref: string;
}) {
  return (
    <div className="space-y-1">
      <RouteLegend />
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-subhead">
        {[
          { href: directionsHref, label: roadsCopy.map.openGoogleMaps },
          { href: wazeHref, label: roadsCopy.map.openWaze },
        ].map(({ href, label }) => (
          <a
            key={label}
            href={href}
            target="_blank"
            rel="noreferrer"
            className={`inline-flex items-center gap-1 ${textLink}`}
          >
            {label}
            <ExternalLink aria-hidden className="size-3.5" />
          </a>
        ))}
      </p>
      <p className="text-footnote text-text-dim">
        {roadsCopy.map.openWazeHint} {roadsCopy.map.navigationNotForTrucks}
      </p>
    </div>
  );
}
