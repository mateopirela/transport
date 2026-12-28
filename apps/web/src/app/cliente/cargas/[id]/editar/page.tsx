import { formatMoney, loadCorrectionsCopy, loadsCopy } from '@transport/shared';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { Notice } from '@/components/auth-forms';
import { LoadForm } from '@/components/loads/load-form';
import { PageHeader } from '@/components/ui/page-header';
import { loadToFormValues } from '@/lib/loads/form';
import { getCompanyLoad, serverRoadFactor, shipperContext } from '@/lib/loads/queries';
import { shipperLoadActions } from '@/lib/loads/status';
import { editLoadPath, loadPath } from '@/lib/routing';

const c = loadsCopy.form;
const n = loadCorrectionsCopy.client;

export const metadata: Metadata = { title: c.editTitle };

export default async function EditLoadPage({ params }: PageProps<'/cliente/cargas/[id]/editar'>) {
  const { id } = await params;
  const { supabase, companyId, can } = await shipperContext(editLoadPath(id), 'loads.send');
  const load = await getCompanyLoad(supabase, companyId, id);
  if (!load) notFound();
  // Contracted or closed loads are read-only (the RPCs refuse them too).
  if (!shipperLoadActions(load.status, load.brokered).edit) redirect(loadPath(load.id));
  // N10: a load Logística already has. Its price stands for the load as it is.
  if (load.brokered && load.revision !== null) {
    const priced = load.brokered_status === 'quoted' || load.brokered_status === 'approved';
    return (
      <>
        <PageHeader title={n.title} description={n.description} />
        {priced && load.proposed_price_cents !== null && (
          <div className="mb-6" data-testid="priced-notice">
            <Notice tone="info">
              {n.pricedNotice(formatMoney(load.proposed_price_cents))}
              {load.brokered_status === 'approved' && ` ${n.searching}`}
            </Notice>
          </div>
        )}
        <LoadForm
          loadId={load.id}
          initialValues={loadToFormValues({
            ...load,
            proposed_price_cents: load.target_price_cents,
          })}
          roadFactor={serverRoadFactor()}
          revision={load.revision}
          // An accepted price replaced the target, and only who reads prices changes it.
          hidePrice={load.brokered_status === 'approved' || !can('loads.view', 'payments.view')}
        />
      </>
    );
  }
  return (
    <>
      <PageHeader
        title={c.editTitle}
        description={load.status === 'draft' ? c.editDescription : c.editPublishedDescription}
      />
      <LoadForm
        loadId={load.id}
        initialValues={loadToFormValues(load)}
        roadFactor={serverRoadFactor()}
        published={load.status !== 'draft'}
      />
    </>
  );
}
