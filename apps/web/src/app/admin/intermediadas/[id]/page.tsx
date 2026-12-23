import { adminPanelCopy, brokeredCopy } from '@transport/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { BrokeredLoadDetail } from '@/components/brokered/brokered-load-detail';
import { adminContext } from '@/lib/admin/queries';
import {
  getAdminBrokered,
  getBrokeredDetails,
  getLoadCorrections,
  getLoadReach,
} from '@/lib/brokered/queries';
import { adminBrokeredPath, adminCompanyPath, adminLoadPath, paths } from '@/lib/routing';

const c = brokeredCopy.admin;

export const metadata: Metadata = { title: c.title };

/** Admin: one brokered load (I6, D39), with its prices, its offers and its trip. */
export default async function AdminBrokeredLoadPage({
  params,
}: PageProps<'/admin/intermediadas/[id]'>) {
  const { id } = await params;
  const supabase = await adminContext(adminBrokeredPath(id));
  const [row, details, reach, corrections] = await Promise.all([
    getAdminBrokered(supabase, id),
    getBrokeredDetails(supabase, id),
    getLoadReach(supabase, id),
    getLoadCorrections(supabase, id),
  ]);
  if (!row || !details) notFound();
  return (
    <BrokeredLoadDetail
      row={row}
      details={details}
      reach={reach}
      corrections={corrections}
      back={{ href: paths.adminBrokered, label: c.back }}
      eyebrow={adminPanelCopy.brokeredDetail.eyebrow}
      shipperHref={adminCompanyPath(row.shipper_company_id)}
      loadHref={adminLoadPath(row.load_id)}
    />
  );
}
