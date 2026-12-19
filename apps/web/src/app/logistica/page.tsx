import { brokeredCopy, logisticsCopy, waveWWebCopy } from '@transport/shared';
import type { Metadata } from 'next';
import Link from 'next/link';

import { BrokeredTable } from '@/components/brokered/brokered-table';
import { Pager } from '@/components/pager';
import { buttonVariants } from '@/components/ui/button';
import { Empty } from '@/components/ui/empty';
import { PageHeader } from '@/components/ui/page-header';
import { Segmented } from '@/components/ui/segmented';
import { BROKERED_PAGE_SIZE, listBrokeredLoads } from '@/lib/brokered/queries';
import { BROKERED_STAGES, parseBrokeredStage } from '@/lib/brokered/stages';
import { logisticsContext } from '@/lib/logistics/context';
import { parsePage, withParams } from '@/lib/pagination';
import { logisticsLoadPath, paths } from '@/lib/routing';

const c = brokeredCopy.logistics;
const w = waveWWebCopy.logistics;

export const metadata: Metadata = { title: c.title };

/**
 * Where Logística lands (W3, D39-E1): the loads the clients sent, by stage.
 * The ones to quote come first; each one opens its prices, its offers and its
 * trip.
 */
export default async function LogisticsPage({ searchParams }: PageProps<'/logistica'>) {
  const { supabase, access } = await logisticsContext(paths.logistics, ['home']);
  // The board reads the loads through RPCs of the principal. Until L4 and L12
  // open them to the employees' permissions, an employee gets a note, not an
  // error from a call the database refuses.
  if (!access.principal) {
    return (
      <>
        <PageHeader title={logisticsCopy.tabs.home} />
        <Empty
          title={logisticsCopy.nav.employeeHomeTitle}
          description={logisticsCopy.nav.employeeHomeDescription}
        />
      </>
    );
  }
  const params = await searchParams;
  const stage = parseBrokeredStage(params.etapa);
  const page = parsePage(params.p);
  const { rows, total } = await listBrokeredLoads(supabase, { stage, page });
  const filters = [
    { value: 'all', label: w.filters.all, href: paths.logistics },
    ...BROKERED_STAGES.map((value) => ({
      value,
      label: brokeredCopy.admin.stage[value],
      href: withParams(paths.logistics, {}, { etapa: value }),
    })),
  ];
  return (
    <>
      <PageHeader title={c.title} description={c.description} />
      <Segmented label={w.filters.label} value={stage ?? 'all'} items={filters} className="mb-6" />
      {rows.length === 0 ? (
        total === 0 &&
        (stage ? (
          <Empty
            title={w.emptyStage}
            action={
              <Link href={paths.logistics} className={buttonVariants({ variant: 'secondary' })}>
                {w.seeAll}
              </Link>
            }
          />
        ) : (
          <Empty title={c.empty} />
        ))
      ) : (
        <BrokeredTable rows={rows} hrefFor={logisticsLoadPath} />
      )}
      <div className="mt-4">
        <Pager
          page={page}
          pageSize={BROKERED_PAGE_SIZE}
          shown={rows.length}
          total={total}
          href={(n) => withParams(paths.logistics, { etapa: stage ?? undefined }, { p: n })}
        />
      </div>
    </>
  );
}
