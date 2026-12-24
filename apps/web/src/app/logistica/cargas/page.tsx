import {
  brokeredCopy,
  logisticsLoadsCopy,
  logisticsOwnerCopy,
  logisticsTrucksCopy,
} from '@transport/shared';
import type { Metadata } from 'next';
import Link from 'next/link';

import { BrokeredTable } from '@/components/brokered/brokered-table';
import { AvailableTrucks } from '@/components/logistics/available-trucks';
import { LoadFilters } from '@/components/logistics/load-filters';
import { MarginInbox } from '@/components/logistics/margin-inbox';
import { Pager } from '@/components/pager';
import { buttonVariants } from '@/components/ui/button';
import { Empty } from '@/components/ui/empty';
import { PageHeader } from '@/components/ui/page-header';
import { Segmented } from '@/components/ui/segmented';
import { BROKERED_STAGES } from '@/lib/brokered/stages';
import {
  hasLoadFilters,
  logisticsLoadFilterParams,
  parseLogisticsLoadFilters,
} from '@/lib/logistics/load-filters';
import { LOGISTICS_LOADS_PAGE_SIZE, listLogisticsLoads } from '@/lib/logistics/loads';
import { canReadLoads } from '@/lib/logistics/access';
import { logisticsContext } from '@/lib/logistics/context';
import { isTrucksView, parseTruckFilters, TRUCKS_VIEW } from '@/lib/logistics/trucks';
import { listAvailableTrucks } from '@/lib/logistics/trucks-query';
import { listMarginApprovals } from '@/lib/logistics/margin';
import { listAssignees } from '@/lib/logistics/responsible';
import { parsePage, withParams } from '@/lib/pagination';
import { logisticsLoadPath, paths } from '@/lib/routing';

const c = logisticsLoadsCopy;

export const metadata: Metadata = { title: c.title };

/**
 * Urgent-quote requests go first, oldest request first (the client waiting the
 * longest). The rest keeps the order the RPC gave, so the 48h filter and the
 * stage filters are unaffected. `Array.prototype.sort` is stable.
 */
function urgentFirst<T extends { urgentQuoteRequestedAt?: string | null }>(rows: T[]): T[] {
  const time = (row: T) =>
    row.urgentQuoteRequestedAt ? Date.parse(row.urgentQuoteRequestedAt) : Number.NaN;
  return [...rows].sort((a, b) => {
    const ta = time(a);
    const tb = time(b);
    const ua = !Number.isNaN(ta);
    const ub = !Number.isNaN(tb);
    if (ua && ub) return ta - tb;
    if (ua) return -1;
    if (ub) return 1;
    return 0;
  });
}

/**
 * Cargas (L4): the loads the clients sent, with their filters (stage, client,
 * person in charge, origin, destination and pickup date). The principal and an
 * employee with `loads.view` read them through the RPC of Logística; each load
 * opens its prices, its offers and, for who may, its cancellation.
 */
export default async function LogisticsLoadsPage({ searchParams }: PageProps<'/logistica/cargas'>) {
  const { supabase, access } = await logisticsContext(paths.logisticsLoads, ['loads']);
  // A key of the tab opens it, but the list is read with loads.view: without it, a note.
  if (!canReadLoads(access)) {
    return (
      <>
        <PageHeader title={c.title} />
        <Empty title={c.noView.title} description={c.noView.description} />
      </>
    );
  }
  const params = await searchParams;
  const views = (
    <Segmented
      label={logisticsTrucksCopy.views.label}
      value={isTrucksView(params) ? TRUCKS_VIEW : 'loads'}
      items={[
        { value: 'loads', label: logisticsTrucksCopy.views.loads, href: paths.logisticsLoads },
        {
          value: TRUCKS_VIEW,
          label: logisticsTrucksCopy.views.trucks,
          href: withParams(paths.logisticsLoads, {}, { vista: TRUCKS_VIEW }),
        },
      ]}
      className="mb-4"
    />
  );
  // The trucks the carriers marked as free (L6): a read-only section of Cargas.
  if (isTrucksView(params)) {
    const truckFilters = parseTruckFilters(params);
    const truckPage = parsePage(params.p);
    const trucks = await listAvailableTrucks(supabase, truckFilters, truckPage);
    return (
      <>
        <PageHeader
          title={logisticsTrucksCopy.title}
          description={logisticsTrucksCopy.description}
        />
        {views}
        <AvailableTrucks
          filters={truckFilters}
          rows={trucks.rows}
          total={trucks.total}
          page={truckPage}
        />
      </>
    );
  }
  const filters = parseLogisticsLoadFilters(params);
  const page = parsePage(params.p);
  const [{ rows: listed, total }, assignees, approvals] = await Promise.all([
    listLogisticsLoads(supabase, filters, page),
    listAssignees(supabase),
    // The requests of margin are the principal's (L5): the RPC refuses anyone else.
    access.principal ? listMarginApprovals(supabase) : Promise.resolve([]),
  ]);
  const rows = urgentFirst(listed);
  const current = logisticsLoadFilterParams(filters);
  const people = (assignees ?? []).map((a) => ({
    userId: a.userId,
    // A person who left the team still names their old loads.
    name: a.active ? a.name : `${a.name} (${logisticsOwnerCopy.responsible.inactive})`,
  }));
  const active = hasLoadFilters({ ...filters, stage: null });
  const stages = [
    {
      value: 'all',
      label: c.filters.stageAll,
      href: withParams(paths.logisticsLoads, { ...current, etapa: undefined }, {}),
    },
    ...BROKERED_STAGES.map((value) => ({
      value,
      label: brokeredCopy.admin.stage[value],
      href: withParams(paths.logisticsLoads, current, { etapa: value }),
    })),
  ];
  return (
    <>
      <PageHeader title={c.title} description={c.description} />
      {views}
      <MarginInbox approvals={approvals} />
      <Segmented
        label={c.filters.stage}
        value={filters.stage ?? 'all'}
        items={stages}
        className="mb-4"
      />
      <LoadFilters filters={filters} responsibles={assignees ? people : null} active={active} />
      {rows.length === 0 && page === 1 ? (
        <Empty
          title={active || filters.stage ? c.emptyFiltered : c.empty}
          action={
            active || filters.stage ? (
              <Link
                href={paths.logisticsLoads}
                className={buttonVariants({ variant: 'secondary' })}
              >
                {c.filters.clear}
              </Link>
            ) : undefined
          }
        />
      ) : rows.length === 0 ? null : (
        <BrokeredTable
          rows={rows}
          hrefFor={logisticsLoadPath}
          responsibles={new Map(people.map((p) => [p.userId, p.name]))}
        />
      )}
      <div className="mt-4">
        <Pager
          page={page}
          pageSize={LOGISTICS_LOADS_PAGE_SIZE}
          shown={rows.length}
          total={total}
          href={(n) => withParams(paths.logisticsLoads, current, { p: n })}
        />
      </div>
    </>
  );
}
