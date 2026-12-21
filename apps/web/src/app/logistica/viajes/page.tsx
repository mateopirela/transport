import {
  formatDate,
  formatDateTime,
  formatTime,
  incidentKindLabels,
  incidentStatusLabels,
  type IncidentKind,
  logisticsTripsCopy,
  LOGISTICS_TRIPS_PAGE_SIZE,
  LOGISTICS_TRIP_VIEW_PARAMS,
  parseLogisticsTripFilters,
  TRIP_STATUSES,
  uiCopy,
  type LogisticsTripView,
} from '@transport/shared';
import type { Metadata } from 'next';
import Link from 'next/link';

import { LogisticsTripsMap } from '@/components/logistics/trips-map';
import { TripFilters } from '@/components/logistics/trip-filters';
import { Pager } from '@/components/pager';
import { AutoRefresh } from '@/components/trips/auto-refresh';
import { TripStatusBadge } from '@/components/trips/trip-status-badge';
import { buttonVariants } from '@/components/ui/button';
import { Empty } from '@/components/ui/empty';
import { PageHeader } from '@/components/ui/page-header';
import { Pill } from '@/components/ui/pill';
import { Segmented } from '@/components/ui/segmented';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import { Tag } from '@/components/ui/tag';
import { logisticsContext } from '@/lib/logistics/context';
import { isLogisticsSignalLost } from '@/lib/logistics/signal';
import {
  listLogisticsIncidents,
  listLogisticsMapTrips,
  LOGISTICS_INCIDENTS_PAGE_SIZE,
  listLogisticsTrips,
} from '@/lib/logistics/trips';
import { withParams } from '@/lib/pagination';
import { logisticsTripPath, paths } from '@/lib/routing';
import { incidentStatusTone } from '@/lib/status-tones';
import { TRIP_REFRESH_MS } from '@/lib/trips/tracking';

const c = logisticsTripsCopy;

export const metadata: Metadata = { title: c.title };

const VIEWS: readonly LogisticsTripView[] = ['active', 'history', 'map', 'incidents'];

/**
 * Logística: the trips of the brokered loads (L7). A list with filters (in
 * progress or history), or the general map of the ones on the road, with their
 * last update and which are late or have an open incident. Postgres decides who
 * reads them (the principal, or an employee with `trips.view`).
 */
export default async function LogisticsTripsPage({ searchParams }: PageProps<'/logistica/viajes'>) {
  const { supabase } = await logisticsContext(paths.logisticsTrips, ['trips']);
  const params = await searchParams;
  const filters = parseLogisticsTripFilters(params, TRIP_STATUSES);
  const viewParam = LOGISTICS_TRIP_VIEW_PARAMS[filters.view];
  const items = VIEWS.map((view) => ({
    value: view,
    label: c.views[view],
    href: withParams(paths.logisticsTrips, { vista: LOGISTICS_TRIP_VIEW_PARAMS[view] }, {}),
  }));
  const header = (
    <>
      <PageHeader title={c.title} description={c.description} />
      <Segmented label={c.views.label} items={items} value={filters.view} className="mb-6" />
    </>
  );

  if (filters.view === 'map') {
    const trips = await listLogisticsMapTrips(supabase, new Date());
    return (
      <>
        <AutoRefresh intervalMs={TRIP_REFRESH_MS} />
        {header}
        <LogisticsTripsMap trips={trips} />
      </>
    );
  }

  if (filters.view === 'incidents') {
    const f = c.followUp;
    const { rows, total } = await listLogisticsIncidents(
      supabase,
      filters.incidentStatus,
      filters.page,
    );
    const statusItems = [
      {
        value: 'all',
        label: f.all,
        href: withParams(paths.logisticsTrips, { vista: 'incidencias' }, {}),
      },
      {
        value: 'open',
        label: f.open,
        href: withParams(paths.logisticsTrips, { vista: 'incidencias', estado: 'abiertas' }, {}),
      },
      {
        value: 'resolved',
        label: f.resolved,
        href: withParams(paths.logisticsTrips, { vista: 'incidencias', estado: 'resueltas' }, {}),
      },
    ];
    return (
      <>
        {header}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <Segmented label={f.status} items={statusItems} value={filters.incidentStatus ?? 'all'} />
          <p className="text-footnote text-text-dim tabular-nums">{f.count(total)}</p>
        </div>
        {rows.length === 0 ? (
          <Empty title={filters.incidentStatus ? f.emptyFiltered : f.empty} />
        ) : (
          <Table
            cards
            headers={[
              f.kind,
              f.route,
              f.carrier,
              f.when,
              f.status,
              { label: uiCopy.actions, srOnly: true },
            ]}
          >
            {rows.map((incident) => (
              <TableRow key={incident.id}>
                <TableCell primary>
                  {incidentKindLabels[incident.kind as IncidentKind]}
                  <span className="block text-meta font-normal text-text-dim">
                    {incident.description}
                  </span>
                </TableCell>
                <TableCell label={f.route}>{incident.route}</TableCell>
                <TableCell label={f.carrier}>{incident.carrierName}</TableCell>
                <TableCell label={f.when} className="whitespace-nowrap tabular-nums">
                  {formatDateTime(incident.occurredAt)}
                </TableCell>
                <TableCell label={f.status}>
                  <Pill tone={incidentStatusTone(incident.status)}>
                    {incidentStatusLabels[incident.status]}
                  </Pill>
                </TableCell>
                <TableCell action>
                  <Link
                    href={logisticsTripPath(incident.tripId)}
                    className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                  >
                    {f.viewTrip}
                  </Link>
                </TableCell>
              </TableRow>
            ))}
          </Table>
        )}
        <div className="mt-4">
          <Pager
            page={filters.page}
            pageSize={LOGISTICS_INCIDENTS_PAGE_SIZE}
            shown={rows.length}
            total={total}
            href={(page) =>
              withParams(
                paths.logisticsTrips,
                {
                  vista: 'incidencias',
                  estado:
                    filters.incidentStatus === 'open'
                      ? 'abiertas'
                      : filters.incidentStatus === 'resolved'
                        ? 'resueltas'
                        : undefined,
                },
                { p: page > 1 ? page : undefined },
              )
            }
          />
        </div>
      </>
    );
  }

  const { rows, total } = await listLogisticsTrips(supabase, filters);
  const now = new Date();
  const hrefOf = (page: number) =>
    withParams(
      paths.logisticsTrips,
      {
        vista: viewParam,
        estado: filters.status ?? undefined,
        q: filters.search ?? undefined,
        incidencias: filters.withOpenIncidents ? '1' : undefined,
        retraso: filters.delayed ? '1' : undefined,
      },
      { p: page > 1 ? page : undefined },
    );
  const filtered = Boolean(
    filters.status || filters.search || filters.withOpenIncidents || filters.delayed,
  );
  return (
    <>
      {header}
      <TripFilters
        action={paths.logisticsTrips}
        filters={filters}
        viewParam={viewParam}
        count={c.count(total)}
      />
      {rows.length === 0 ? (
        <Empty
          title={filtered ? c.emptyFiltered : c.empty}
          description={filtered ? undefined : c.emptyHelp}
        />
      ) : (
        <Table
          cards
          headers={[
            c.columns.route,
            c.columns.client,
            c.columns.carrier,
            c.columns.pickup,
            c.columns.status,
            { label: uiCopy.actions, srOnly: true },
          ]}
        >
          {rows.map((trip) => {
            const noSignal = isLogisticsSignalLost(trip.status, trip.lastLocatedAt, now);
            return (
              <TableRow key={trip.id}>
                <TableCell primary>{trip.route}</TableCell>
                <TableCell label={c.columns.client}>{trip.shipperName}</TableCell>
                <TableCell label={c.columns.carrier}>
                  {trip.carrierName}
                  {trip.plate && (
                    <span className="block text-meta text-text-dim">{trip.plate}</span>
                  )}
                </TableCell>
                <TableCell label={c.columns.pickup} className="whitespace-nowrap tabular-nums">
                  {formatDate(trip.pickupAt)}
                  {trip.lastLocatedAt && (
                    <span className="block text-meta text-text-dim">
                      {c.lastSeen(formatTime(trip.lastLocatedAt))}
                    </span>
                  )}
                </TableCell>
                <TableCell label={c.columns.status}>
                  <span className="flex flex-wrap items-center gap-2">
                    <TripStatusBadge status={trip.status} />
                    {trip.openIncidents > 0 && (
                      <Tag tone="problem">{c.openIncidents(trip.openIncidents)}</Tag>
                    )}
                    {trip.delayed && <Tag tone="pending">{c.delayedTag}</Tag>}
                    {noSignal && <Tag tone="problem">{c.noSignalTag}</Tag>}
                  </span>
                </TableCell>
                <TableCell action>
                  <Link
                    href={logisticsTripPath(trip.id)}
                    className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                  >
                    {c.open}
                  </Link>
                </TableCell>
              </TableRow>
            );
          })}
        </Table>
      )}
      <div className="mt-4">
        <Pager
          page={filters.page}
          pageSize={LOGISTICS_TRIPS_PAGE_SIZE}
          shown={rows.length}
          total={total}
          href={hrefOf}
        />
      </div>
    </>
  );
}
