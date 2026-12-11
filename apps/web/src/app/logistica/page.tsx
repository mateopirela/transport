import { brokeredCopy } from '@transport/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { BrokeredTable } from '@/components/brokered/brokered-table';
import { Empty } from '@/components/ui/empty';
import { Notice } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import { loadAdminBrokered } from '@/lib/brokered/queries';
import { paths } from '@/lib/routing';
import { requireAccess } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';

const c = brokeredCopy.logistics;

export const metadata: Metadata = { title: c.title };

/**
 * Where Logística lands (W2, D39-E1): the loads the clients sent, read only.
 * Quoting, the offers and the trips come with its area (W3); the RPCs already
 * answer it.
 */
export default async function LogisticsPage() {
  await requireAccess(paths.logistics);
  const supabase = await createClient();
  if (!supabase) notFound();
  const rows = await loadAdminBrokered(supabase);
  return (
    <>
      <PageHeader title={c.title} description={c.description} />
      <div className="space-y-6">
        <Notice tone="info">{c.comingSoon}</Notice>
        {rows.length === 0 ? <Empty title={c.empty} /> : <BrokeredTable rows={rows} />}
      </div>
    </>
  );
}
