import { logisticsCopy } from '@transport/shared';
import type { Metadata } from 'next';
import Link from 'next/link';

import { BrokeredTable } from '@/components/brokered/brokered-table';
import { buttonVariants } from '@/components/ui/button';
import { Empty } from '@/components/ui/empty';
import { PageHeader } from '@/components/ui/page-header';
import { logisticsContext } from '@/lib/logistics/context';
import { getLogisticsHome } from '@/lib/logistics/home';
import { logisticsLoadPath, paths } from '@/lib/routing';

const c = logisticsCopy.home;

export const metadata: Metadata = { title: c.title };

const mxn = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

/** Amounts come from the RPCs in centavos; format them for display only. */
function formatCentavos(centavos: number): string {
  return mxn.format(centavos / 100);
}

function Kpi({ label, value, href }: { label: string; value: string; href?: string }) {
  const body = (
    <div className="rounded-lg border border-border bg-card p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
    </div>
  );
  return href ? (
    <Link href={href} className="block hover:opacity-90">
      {body}
    </Link>
  ) : (
    body
  );
}

/**
 * Inicio tab of the Logística operations center: what needs attention today
 * (loads to quote, quotes waiting on the client, pending offers, active trips,
 * incidents), the month's revenue and estimated margin, and the urgent loads.
 * The margin only comes back from the database for staff with the `finance`
 * permission; without it the card is hidden.
 */
export default async function LogisticsPage() {
  const { supabase } = await logisticsContext(paths.logistics);
  const home = await getLogisticsHome(supabase);
  const loadsHref = `${paths.logistics}/cargas`;
  const tripsHref = `${paths.logistics}/viajes`;
  return (
    <>
      <PageHeader title={c.title} description={c.description} />
      <section aria-label={c.kpisLabel} className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Kpi label={c.kpis.toQuote} value={String(home.toQuote)} href={`${loadsHref}?etapa=por_cotizar`} />
        <Kpi label={c.kpis.awaitingClient} value={String(home.awaitingClient)} href={loadsHref} />
        <Kpi label={c.kpis.pendingOffers} value={String(home.pendingOffers)} href={loadsHref} />
        <Kpi label={c.kpis.activeTrips} value={String(home.activeTrips)} href={tripsHref} />
        <Kpi label={c.kpis.incidents} value={String(home.incidents)} href={tripsHref} />
        {home.monthRevenue !== null && (
          <Kpi label={c.kpis.monthRevenue} value={formatCentavos(home.monthRevenue)} />
        )}
        {home.monthMargin !== null && (
          <Kpi label={c.kpis.monthMargin} value={formatCentavos(home.monthMargin)} />
        )}
      </section>
      <section aria-labelledby="urgent-loads">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="urgent-loads" className="text-lg font-semibold">
            {c.urgentTitle}
          </h2>
          <Link href={loadsHref} className={buttonVariants({ variant: 'secondary' })}>
            {c.seeAllLoads}
          </Link>
        </div>
        {home.urgent.length === 0 ? (
          <Empty title={c.urgentEmpty} />
        ) : (
          <BrokeredTable rows={home.urgent} hrefFor={logisticsLoadPath} />
        )}
      </section>
    </>
  );
}
