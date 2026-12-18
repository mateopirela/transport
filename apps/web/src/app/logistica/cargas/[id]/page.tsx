import { brokeredCopy, logisticsCopy, waveWWebCopy } from '@transport/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { BrokeredLoadDetail } from '@/components/brokered/brokered-load-detail';
import { getAdminBrokered, getBrokeredDetails } from '@/lib/brokered/queries';
import { logisticsContext } from '@/lib/logistics/context';
import { getLoadMargin } from '@/lib/logistics/finance';
import { logisticsLoadPath, paths } from '@/lib/routing';

const c = brokeredCopy.logistics;
const m = logisticsCopy.margin;

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const percent = new Intl.NumberFormat('es-MX', {
  style: 'percent',
  minimumFractionDigits: 0,
  maximumFractionDigits: 1,
});

export const metadata: Metadata = { title: c.title };

/**
 * Logística (W3, D39-E1): one load of a client. It quotes it, changes the
 * carriers' rate, answers their offers and follows its trip. It links to
 * nothing of the admin's.
 */
export default async function LogisticsLoadPage({ params }: PageProps<'/logistica/cargas/[id]'>) {
  const { id } = await params;
  const { supabase } = await logisticsContext(logisticsLoadPath(id));
  const [row, details, margin] = await Promise.all([
    getAdminBrokered(supabase, id),
    getBrokeredDetails(supabase, id),
    getLoadMargin(supabase, id),
  ]);
  if (!row || !details) notFound();
  return (
    <>
      <BrokeredLoadDetail
        row={row}
        details={details}
        back={{ href: paths.logistics, label: waveWWebCopy.logistics.back }}
        eyebrow={c.area}
      />
      {margin && margin.offers.length > 0 ? (
        <section aria-labelledby="load-margin-title" className="mx-auto mt-6 w-full max-w-5xl px-4">
          <h2 id="load-margin-title" className="text-lg font-semibold">
            {m.title}
          </h2>
          <p className="text-muted-foreground text-sm">
            {m.minimumLabel}: {percent.format(margin.minimumPct / 100)}
          </p>
          <ul className="mt-3 divide-y rounded-md border">
            {margin.offers.map((offer) => {
              const below = offer.requiresOverride;
              const status = offer.override?.status ?? null;
              return (
                <li key={offer.id} className="flex flex-col gap-1 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{money.format(offer.amountCents / 100)}</span>
                    <span>
                      {m.marginLabel}: {money.format(offer.marginCents / 100)} (
                      {percent.format(offer.marginPct / 100)})
                    </span>
                  </div>
                  {below ? (
                    <p role="status" className="text-sm text-amber-700">
                      {status === 'approved'
                        ? m.overrideApproved
                        : status === 'rejected'
                          ? m.overrideRejected
                          : status === 'pending'
                            ? m.overridePending
                            : m.belowMinimum}
                    </p>
                  ) : (
                    <p className="text-muted-foreground text-sm">{m.withinMinimum}</p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </>
  );
}
