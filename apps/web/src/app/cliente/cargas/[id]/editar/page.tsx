import { loadsCopy } from '@transport/shared';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { LoadForm } from '@/components/loads/load-form';
import { PageHeader } from '@/components/ui/page-header';
import { requireClientPermission } from '@/lib/client/access';
import { loadToFormValues } from '@/lib/loads/form';
import {
  directPublishingOpen,
  getCompanyLoad,
  serverRoadFactor,
  shipperContext,
} from '@/lib/loads/queries';
import { shipperLoadActions } from '@/lib/loads/status';
import { editLoadPath, loadPath } from '@/lib/routing';

const c = loadsCopy.form;

export const metadata: Metadata = { title: c.editTitle };

export default async function EditLoadPage({ params }: PageProps<'/cliente/cargas/[id]/editar'>) {
  const { id } = await params;
  // Editing a load (including requesting a major change) needs the same
  // permission as publishing one; the RPC re-checks it in the database.
  await requireClientPermission('publish_loads');
  const { supabase, companyId } = await shipperContext(editLoadPath(id));
  const load = await getCompanyLoad(supabase, companyId, id);
  if (!load) notFound();
  // The edit controls depend on the load status: contracted or closed loads
  // are not editable from here (the RPC refuses them too), and neither are the
  // loads sent to the platform (I6).
  if (!shipperLoadActions(load.status, load.brokered).edit) redirect(loadPath(load.id));
  // A load already published directly keeps its price; a draft's is the target
  // it will be sent with (W2, D39-E1).
  const directPublishing = load.status !== 'draft' || (await directPublishingOpen(supabase));
  return (
    <>
      <PageHeader title={c.editTitle} description={c.editDescription} />
      <LoadForm
        loadId={load.id}
        initialValues={loadToFormValues(load)}
        roadFactor={serverRoadFactor()}
        directPublishing={directPublishing}
      />
    </>
  );
}
