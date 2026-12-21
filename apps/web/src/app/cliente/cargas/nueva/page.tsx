import { brokeredCopy, loadsCopy } from '@transport/shared';
import type { Metadata } from 'next';

import { LoadForm } from '@/components/loads/load-form';
import { PageHeader } from '@/components/ui/page-header';
import { requireClientPermission } from '@/lib/client/access';
import { directPublishingOpen, serverRoadFactor, shipperContext } from '@/lib/loads/queries';
import { paths } from '@/lib/routing';

const c = loadsCopy.form;

export const metadata: Metadata = { title: c.newTitle };

export default async function NewLoadPage() {
  const { supabase } = await shipperContext(paths.newLoad);
  await requireClientPermission('publish_loads');
  const directPublishing = await directPublishingOpen(supabase);
  return (
    <>
      <PageHeader
        title={c.newTitle}
        description={directPublishing ? c.newDescription : brokeredCopy.shipper.formDescription}
      />
      <LoadForm roadFactor={serverRoadFactor()} directPublishing={directPublishing} />
    </>
  );
}
