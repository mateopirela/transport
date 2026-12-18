import { brokeredCopy, logisticsCopy, waveWWebCopy } from '@transport/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { BrokeredLoadDetail } from '@/components/brokered/brokered-load-detail';
import { LogisticsLoadActions } from '@/components/logistics/load-actions';
import { getAdminBrokered, getBrokeredDetails } from '@/lib/brokered/queries';
import { logisticsContext } from '@/lib/logistics/context';
import { getLoadInternalPricing, listLogisticsResponsibles } from '@/lib/logistics/loads';
import { logisticsLoadPath, paths } from '@/lib/routing';

const c = brokeredCopy.logistics;

export const metadata: Metadata = { title: c.title };

/**
 * Logística (W3, D39-E1): one load of a client. It quotes it, changes the
 * carriers' rate, answers their offers and follows its trip. It links to
 * nothing of the admin's. The internal margin is only shown with the
 * `finance` permission.
 */
export default async function LogisticsLoadPage({ params }: PageProps<'/logistica/cargas/[id]'>) {
  const { id } = await params;
  const { supabase, staff } = await logisticsContext(logisticsLoadPath(id));
  const canFinance = staff.is_primary || staff.permissions.finance === true;
  const canEditLoads = staff.is_primary || staff.permissions.loads === true;

  const [row, details, pricing, responsibles] = await Promise.all([
    getAdminBrokered(supabase, id),
    getBrokeredDetails(supabase, id),
    canFinance ? getLoadInternalPricing(supabase, id) : Promise.resolve(null),
    canEditLoads ? listLogisticsResponsibles(supabase) : Promise.resolve([]),
  ]);
  if (!row || !details) notFound();

  const m = logisticsCopy.loads;
  return (
    <div className="flex flex-col gap-6">
      <BrokeredLoadDetail
        row={row}
        details={details}
        back={{ href: paths.logistics, label: waveWWebCopy.logistics.back }}
        eyebrow={c.area}
      />
      {canEditLoads ? (
        <LogisticsLoadActions loadId={id} responsibles={responsibles} />
      ) : (
        <p className="text-sm text-muted-foreground">{m.readOnlyNotice}</p>
      )}
      {canFinance && pricing ? (
        <section aria-labelledby="internal-margin-title" className="rounded-lg border p-4">
          <h2 id="internal-margin-title" className="text-base font-semibold">
            {m.margin.title}
          </h2>
          <p className="text-sm text-muted-foreground">{m.margin.confidentialNotice}</p>
          <dl className="mt-3 grid gap-3 sm:grid-cols-3">
            <div>
              <dt className="text-sm text-muted-foreground">{m.margin.clientPrice}</dt>
              <dd className="font-medium">{pricing.clientPrice}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">{m.margin.carrierRate}</dt>
              <dd className="font-medium">{pricing.carrierRate}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">{m.margin.margin}</dt>
              <dd className="font-medium">{pricing.margin}</dd>
            </div>
          </dl>
        </section>
      ) : null}
    </div>
  );
}
