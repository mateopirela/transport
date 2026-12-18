import { brokeredCopy, canUse, logisticsCopy, waveWWebCopy } from '@transport/shared';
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
const h = logisticsCopy.home;

export const metadata: Metadata = { title: c.title };

type AttentionItem = { key: string; label: string; count: number; href: string };

/**
 * Where Logística lands (W3, D39-E1): the loads the clients sent, by stage.
 * The ones to quote come first; each one opens its prices, its offers and its
 * trip.
 */
export default async function LogisticsPage({ searchParams }: PageProps<'/logistica'>) {
  const { supabase, isLead, permissions } = await logisticsContext(paths.logistics);
  const params = await searchParams;
  const stage = parseBrokeredStage(params.etapa);
  const page = parsePage(params.p);
  const { rows, total } = await listBrokeredLoads(supabase, { stage, page });

  // Pending attention: each count is only queried (and its shortcut only shown)
  // when the user may act on it. RLS enforces the same rules in the database.
  const canIncidents = canUse(permissions, 'trips.incidents');
  const canClose = canUse(permissions, 'trips.close');
  const [authorizations, incidents, toClose] = await Promise.all([
    isLead
      ? supabase
          .from('margin_override_requests')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'pending')
      : null,
    canIncidents
      ? supabase
          .from('trip_incidents')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'open')
      : null,
    canClose
      ? supabase.from('trips').select('id', { count: 'exact', head: true }).eq('status', 'delivered')
      : null,
  ]);
  const attention: AttentionItem[] = [];
  if (authorizations) {
    attention.push({
      key: 'authorizations',
      label: h.authorizations,
      count: authorizations.count ?? 0,
      href: '/logistica/finanzas',
    });
  }
  if (incidents) {
    attention.push({
      key: 'incidents',
      label: h.incidents,
      count: incidents.count ?? 0,
      href: '/logistica/viajes?seccion=incidencias',
    });
  }
  if (toClose) {
    attention.push({
      key: 'toClose',
      label: h.toClose,
      count: toClose.count ?? 0,
      href: '/logistica/viajes?seccion=cierre',
    });
  }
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
      {attention.length > 0 && (
        <section aria-labelledby="logistics-attention" className="mb-6">
          <h2 id="logistics-attention" className="mb-2 text-sm font-semibold">
            {h.attentionTitle}
          </h2>
          <ul className="grid gap-3 sm:grid-cols-3">
            {attention.map((item) => (
              <li key={item.key}>
                <Link
                  href={item.href}
                  className="block rounded-lg border p-4 transition hover:bg-black/5"
                >
                  <span className="block text-2xl font-semibold">{item.count}</span>
                  <span className="block text-sm">{item.label}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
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
