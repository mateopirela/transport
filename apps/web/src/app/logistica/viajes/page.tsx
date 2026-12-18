import {
  adminPanelCopy,
  brokeredCopy,
  formatDate,
  logisticsCopy,
  uiCopy,
  waveWWebCopy,
} from '@transport/shared';
import type { Metadata } from 'next';
import Link from 'next/link';

import { ActiveTripsMap } from '@/components/logistics/active-trips-map';
import { Pager } from '@/components/pager';
import { TripStatusBadge } from '@/components/trips/trip-status-badge';
import { buttonVariants } from '@/components/ui/button';
import { Empty } from '@/components/ui/empty';
import { PageHeader } from '@/components/ui/page-header';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import { logisticsContext } from '@/lib/logistics/context';
import {
  listActiveTripsForMap,
  listLogisticsTrips,
  LOGISTICS_TRIPS_PAGE_SIZE,
} from '@/lib/logistics/trips';
import { parsePage, withParams } from '@/lib/pagination';
import { logisticsLoadPath, paths } from '@/lib/routing';

const c = waveWWebCopy.logistics.trips;
const b = brokeredCopy.admin;
const t = logisticsCopy.trips;

export const metadata: Metadata = { title: c.title };

const FILTER_KEYS = [
  'status',
  'client',
  'carrier',
  'route',
  'from',
  'to',
  'responsible',
] as const;

type FilterKey = (typeof FILTER_KEYS)[number];

function firstValue(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  const trimmed = raw?.trim();
  return trimmed ? trimmed.slice(0, 120) : undefined;
}

const INPUT_CLASS =
  'w-full rounded-md border border-border bg-background px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2';

function FilterField({
  name,
  label,
  value,
  type = 'text',
}: {
  name: FilterKey;
  label: string;
  value: string | undefined;
  type?: 'text' | 'date';
}) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium">{label}</span>
      <input name={name} type={type} defaultValue={value ?? ''} className={INPUT_CLASS} />
    </label>
  );
}

/**
 * Logística: the trips of the clients' loads with their status (W3, D39-E1).
 * Its events, photos and position are the carrier's and the client's.
 */
export default async function LogisticsTripsPage({ searchParams }: PageProps<'/logistica/viajes'>) {
  const { supabase } = await logisticsContext(paths.logisticsTrips);
  const params = await searchParams;
  const page = parsePage(params.p);
  const filters: Partial<Record<FilterKey, string>> = {};
  for (const key of FILTER_KEYS) {
    const value = firstValue(params[key]);
    if (value) filters[key] = value;
  }
  const hasFilters = Object.keys(filters).length > 0;
  const [{ rows, total }, activeTrips] = await Promise.all([
    listLogisticsTrips(supabase, page, filters),
    listActiveTripsForMap(supabase),
  ]);
  return (
    <>
      <PageHeader title={c.title} description={c.description} />
      <section aria-label={t.mapTitle} className="mb-6">
        <h2 className="mb-2 text-base font-semibold">{t.mapTitle}</h2>
        <ActiveTripsMap trips={activeTrips} />
      </section>
      <form
        method="get"
        action={paths.logisticsTrips}
        className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        <FilterField name="status" label={t.filters.status} value={filters.status} />
        <FilterField name="client" label={t.filters.client} value={filters.client} />
        <FilterField name="carrier" label={t.filters.carrier} value={filters.carrier} />
        <FilterField name="route" label={t.filters.route} value={filters.route} />
        <FilterField name="responsible" label={t.filters.responsible} value={filters.responsible} />
        <FilterField name="from" label={t.filters.from} value={filters.from} type="date" />
        <FilterField name="to" label={t.filters.to} value={filters.to} type="date" />
        <div className="flex items-end gap-2">
          <button type="submit" className={buttonVariants({ variant: 'primary', size: 'sm' })}>
            {t.filters.apply}
          </button>
          {hasFilters && (
            <Link
              href={paths.logisticsTrips}
              className={buttonVariants({ variant: 'secondary', size: 'sm' })}
            >
              {t.filters.clear}
            </Link>
          )}
        </div>
      </form>
      {rows.length === 0 ? (
        total === 0 && (
          <Empty
            title={hasFilters ? t.noResults : c.empty}
            description={hasFilters ? t.noResultsHelp : c.emptyHelp}
          />
        )
      ) : (
        <Table
          cards
          headers={[
            adminPanelCopy.brokered.route,
            b.shipper,
            b.columns.carrier,
            b.pickup,
            b.columns.status,
            t.columns.fleet,
            { label: uiCopy.actions, srOnly: true },
          ]}
        >
          {rows.map((trip) => (
            <TableRow key={trip.id}>
              <TableCell primary>{trip.route}</TableCell>
              <TableCell label={b.shipper}>{trip.shipperName}</TableCell>
              <TableCell label={b.columns.carrier}>{trip.carrierName}</TableCell>
              <TableCell label={b.pickup} className="whitespace-nowrap tabular-nums">
                {formatDate(trip.pickupAt)}
              </TableCell>
              <TableCell label={b.columns.status}>
                <TripStatusBadge status={trip.status} />
              </TableCell>
              <TableCell label={t.columns.fleet}>
                <span className="block">{trip.truckLabel ?? t.unassigned}</span>
                <span className="block text-sm text-muted-foreground">
                  {trip.operatorName ?? t.unassigned}
                </span>
              </TableCell>
              <TableCell action>
                <div className="flex flex-wrap gap-2">
                  <Link
                    href={logisticsLoadPath(trip.loadId)}
                    className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                  >
                    {c.open}
                  </Link>
                  <Link
                    href={`${logisticsLoadPath(trip.loadId)}#gps`}
                    className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                  >
                    {t.links.gps}
                  </Link>
                  <Link
                    href={`${logisticsLoadPath(trip.loadId)}#documents`}
                    className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                  >
                    {t.links.documents}
                  </Link>
                  <Link
                    href={`${logisticsLoadPath(trip.loadId)}#evidence`}
                    className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                  >
                    {t.links.evidence}
                  </Link>
                  <Link
                    href={`${logisticsLoadPath(trip.loadId)}#incidents`}
                    className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                  >
                    {t.links.incidents}
                  </Link>
                  <Link
                    href={`${logisticsLoadPath(trip.loadId)}#history`}
                    className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                  >
                    {t.links.history}
                  </Link>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </Table>
      )}
      <div className="mt-4">
        <Pager
          page={page}
          pageSize={LOGISTICS_TRIPS_PAGE_SIZE}
          shown={rows.length}
          total={total}
          href={(n) => withParams(paths.logisticsTrips, filters, { p: n })}
        />
      </div>
    </>
  );
}
