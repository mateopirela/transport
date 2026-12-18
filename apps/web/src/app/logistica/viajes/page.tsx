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

import { Pager } from '@/components/pager';
import { TripStatusBadge } from '@/components/trips/trip-status-badge';
import { buttonVariants } from '@/components/ui/button';
import { Empty } from '@/components/ui/empty';
import { PageHeader } from '@/components/ui/page-header';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import { logisticsContext } from '@/lib/logistics/context';
import { listLogisticsTrips, LOGISTICS_TRIPS_PAGE_SIZE } from '@/lib/logistics/trips';
import { parsePage, withParams } from '@/lib/pagination';
import { logisticsLoadPath, paths } from '@/lib/routing';

const c = waveWWebCopy.logistics.trips;
const b = brokeredCopy.admin;
const s = logisticsCopy.trips.sections;

export const metadata: Metadata = { title: c.title };

const TRIP_FILTERS = ['all', 'incidents', 'documents', 'closure'] as const;
type TripFilter = (typeof TRIP_FILTERS)[number];

function parseFilter(value: string | string[] | undefined): TripFilter {
  const v = Array.isArray(value) ? value[0] : value;
  return TRIP_FILTERS.find((f) => f === v) ?? 'all';
}

function filterQuery(filter: TripFilter): Record<string, string> {
  return filter === 'all' ? {} : { vista: filter };
}

/**
 * Logística: the trips of the clients' loads with their status (W3, D39-E1).
 * Its events, photos and position are the carrier's and the client's.
 */
export default async function LogisticsTripsPage({ searchParams }: PageProps<'/logistica/viajes'>) {
  const { supabase } = await logisticsContext(paths.logisticsTrips);
  const params = await searchParams;
  const page = parsePage(params.p);
  const filter = parseFilter(params.vista);
  const { rows, total } = await listLogisticsTrips(supabase, page, { filter });
  return (
    <>
      <PageHeader title={c.title} description={c.description} />
      <nav aria-label={s.label} className="mb-4 flex flex-wrap gap-2">
        {TRIP_FILTERS.map((f) => (
          <Link
            key={f}
            href={withParams(paths.logisticsTrips, {}, filterQuery(f))}
            aria-current={f === filter ? 'page' : undefined}
            className={buttonVariants({
              variant: f === filter ? 'primary' : 'secondary',
              size: 'sm',
            })}
          >
            {s[f]}
          </Link>
        ))}
      </nav>
      {rows.length === 0 ? (
        total === 0 && <Empty title={c.empty} description={c.emptyHelp} />
      ) : (
        <Table
          cards
          headers={[
            adminPanelCopy.brokered.route,
            b.shipper,
            b.columns.carrier,
            b.pickup,
            b.columns.status,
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
              <TableCell action>
                <Link
                  href={logisticsLoadPath(trip.loadId)}
                  className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                >
                  {c.open}
                </Link>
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
          href={(n) => withParams(paths.logisticsTrips, {}, { ...filterQuery(filter), p: n })}
        />
      </div>
    </>
  );
}
