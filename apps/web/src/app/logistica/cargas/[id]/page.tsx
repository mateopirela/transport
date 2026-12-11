import { brokeredCopy, waveWWebCopy } from '@transport/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { BrokeredLoadDetail } from '@/components/brokered/brokered-load-detail';
import { getAdminBrokered, getBrokeredDetails } from '@/lib/brokered/queries';
import { logisticsContext } from '@/lib/logistics/context';
import { logisticsLoadPath, paths } from '@/lib/routing';

const c = brokeredCopy.logistics;

export const metadata: Metadata = { title: c.title };

/**
 * Logística (W3, D39-E1): one load of a client. It quotes it, changes the
 * carriers' rate, answers their offers and follows its trip. It links to
 * nothing of the admin's.
 */
export default async function LogisticsLoadPage({ params }: PageProps<'/logistica/cargas/[id]'>) {
  const { id } = await params;
  const { supabase } = await logisticsContext(logisticsLoadPath(id));
  const [row, details] = await Promise.all([
    getAdminBrokered(supabase, id),
    getBrokeredDetails(supabase, id),
  ]);
  if (!row || !details) notFound();
  return (
    <BrokeredLoadDetail
      row={row}
      details={details}
      back={{ href: paths.logistics, label: waveWWebCopy.logistics.back }}
      eyebrow={c.area}
    />
  );
}
