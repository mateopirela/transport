import { brokeredCopy } from '@transport/shared';
import type { Metadata } from 'next';

import { BrokeredTable } from '@/components/brokered/brokered-table';
import { Empty } from '@/components/ui/empty';
import { PageHeader } from '@/components/ui/page-header';
import { adminContext } from '@/lib/admin/queries';
import { loadAdminBrokered } from '@/lib/brokered/queries';
import { adminBrokeredPath, paths } from '@/lib/routing';

const c = brokeredCopy.admin;

export const metadata: Metadata = { title: c.title };

/**
 * Admin: the loads clients sent to the platform (I6, D39), in a table. The
 * requests to quote come first; each one opens its prices and the carriers'
 * offers.
 */
export default async function AdminBrokeredPage() {
  const supabase = await adminContext(paths.adminBrokered);
  const rows = await loadAdminBrokered(supabase);
  return (
    <>
      <PageHeader title={c.title} description={c.description} />
      {rows.length === 0 ? (
        <Empty title={c.empty} />
      ) : (
        <BrokeredTable rows={rows} hrefFor={adminBrokeredPath} />
      )}
    </>
  );
}
