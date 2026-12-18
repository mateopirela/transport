import { brokeredCopy, waveWWebCopy } from '@transport/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { BrokeredLoadDetail } from '@/components/brokered/brokered-load-detail';
import { getAdminBrokered, getBrokeredDetails } from '@/lib/brokered/queries';
import { requireLogisticsPermission } from '@/lib/logistics/context';
import { logisticsLoadPath, paths } from '@/lib/routing';

const c = brokeredCopy.logistics;

export const metadata: Metadata = { title: c.title };

/** Field-name fragments that carry price, cost or margin data. */
const FINANCIAL_KEY = /price|cost|margin|amount|rate|fee|payout|earning/i;

/**
 * Removes financial fields (top level) from a record. Finance is owner-only, so
 * employees never receive price/cost/margin data, not even hidden in the UI.
 */
function stripFinancialFields<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => !FINANCIAL_KEY.test(key)),
  ) as T;
}

/**
 * Logística (W3, D39-E1): one load of a client. It quotes it, changes the
 * carriers' rate, answers their offers and follows its trip. It links to
 * nothing of the admin's.
 */
export default async function LogisticsLoadPage({ params }: PageProps<'/logistica/cargas/[id]'>) {
  const { id } = await params;
  const { supabase, isOwner } = await requireLogisticsPermission(
    'tab:cargas',
    logisticsLoadPath(id),
  );
  const [row, details] = await Promise.all([
    getAdminBrokered(supabase, id),
    getBrokeredDetails(supabase, id),
  ]);
  if (!row || !details) notFound();
  // Finance is owner-only: employees get the load without price/cost/margin.
  return (
    <BrokeredLoadDetail
      row={isOwner ? row : stripFinancialFields(row)}
      details={isOwner ? details : stripFinancialFields(details)}
      back={{ href: paths.logistics, label: waveWWebCopy.logistics.back }}
      eyebrow={c.area}
    />
  );
}
