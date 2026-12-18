import { notFound } from 'next/navigation';
import { canUse, logisticsCopy } from '@transport/shared';

import { requireLogisticsFeature } from '@/lib/logistics/context';
import { getLogisticsTripDetail } from '@/lib/logistics/trips';
import { closeTripAction } from '@/lib/logistics/closure-actions';
import { IncidentsPanel } from '@/components/logistics/incidents-panel';
import { TripClosurePanel } from '@/components/logistics/trip-closure-panel';
import { TripDocumentsReview } from '@/components/logistics/trip-documents-review';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ id: string }>;
};

const copy = logisticsCopy.tripDetail;

function formatMoney(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '—';
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
  }).format(cents / 100);
}

export default async function LogisticsTripDetailPage({ params }: PageProps) {
  const { id } = await params;
  const context = await requireLogisticsFeature('trips.view');

  const trip = await getLogisticsTripDetail(id);
  if (!trip) notFound();

  const canSeeProfit = canUse(context.permissions, 'finance.view_trip_profit');
  const canManageDocuments = canUse(context.permissions, 'trips.review_documents');
  const canManageIncidents = canUse(context.permissions, 'trips.manage_incidents');
  const canClose = canUse(context.permissions, 'trips.close');

  const profitCents =
    canSeeProfit && trip.priceCents !== null && trip.finalCostCents !== null
      ? trip.priceCents - trip.finalCostCents
      : null;

  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">{copy.title}</h1>
        <p className="text-sm text-muted-foreground">
          {trip.originLabel} → {trip.destinationLabel}
        </p>
        <p className="text-sm text-muted-foreground">
          {copy.statusLabel}: {trip.statusLabel}
        </p>
      </header>

      <section aria-labelledby="trip-summary" className="space-y-2">
        <h2 id="trip-summary" className="text-lg font-medium">
          {copy.sections.summary}
        </h2>
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <dt className="text-sm text-muted-foreground">{copy.fields.client}</dt>
            <dd>{trip.clientName ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">{copy.fields.carrier}</dt>
            <dd>{trip.carrierName ?? '—'}</dd>
          </div>
        </dl>
      </section>

      {canSeeProfit ? (
        <section aria-labelledby="trip-profit" className="space-y-2">
          <h2 id="trip-profit" className="text-lg font-medium">
            {copy.sections.profit}
          </h2>
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <dt className="text-sm text-muted-foreground">{copy.fields.price}</dt>
              <dd>{formatMoney(trip.priceCents)}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">{copy.fields.finalCost}</dt>
              <dd>
                {trip.finalCostCents === null ? copy.costPending : formatMoney(trip.finalCostCents)}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">{copy.fields.profit}</dt>
              <dd>{formatMoney(profitCents)}</dd>
            </div>
          </dl>
        </section>
      ) : null}

      <section aria-labelledby="trip-incidents" className="space-y-2">
        <h2 id="trip-incidents" className="text-lg font-medium">
          {copy.sections.incidents}
        </h2>
        <IncidentsPanel
          tripId={trip.id}
          incidents={trip.incidents}
          canManage={canManageIncidents}
        />
      </section>

      <section aria-labelledby="trip-documents" className="space-y-2">
        <h2 id="trip-documents" className="text-lg font-medium">
          {copy.sections.documents}
        </h2>
        <TripDocumentsReview
          tripId={trip.id}
          documents={trip.documents}
          canReview={canManageDocuments}
        />
      </section>

      <section aria-labelledby="trip-closure" className="space-y-2">
        <h2 id="trip-closure" className="text-lg font-medium">
          {copy.sections.closure}
        </h2>
        <TripClosurePanel
          tripId={trip.id}
          closureInput={trip.closureInput}
          closedAt={trip.closedAt}
          canClose={canClose}
          closeAction={closeTripAction}
        />
      </section>
    </div>
  );
}