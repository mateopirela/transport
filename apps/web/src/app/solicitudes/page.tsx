import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { RequestForm } from '@/components/pipeline/request-form';
import { RealtimeRefresh } from '@/components/realtime/realtime-refresh';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { pipelineCopy } from '@/lib/pipeline/copy';
import { listClientRequests } from '@/lib/pipeline/queries';
import { requireAccess } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';

import { RequestList } from './request-list';

export const metadata: Metadata = { title: pipelineCopy.title };

export default async function SolicitudesPage() {
  const viewer = await requireAccess('/solicitudes');
  const supabase = await createClient();

  if (!supabase) notFound();
  const { rows } = await listClientRequests(supabase, viewer.userId);

  return (
    <>
      <PageHeader title={pipelineCopy.title} description={pipelineCopy.description} />

      <div className="space-y-8">
        <Panel title={pipelineCopy.newRequest.title}>
          <RequestForm className="px-5 py-5" />
        </Panel>

        <Panel title={pipelineCopy.list.title}>
          <RequestList rows={rows} />
        </Panel>
      </div>
      <RealtimeRefresh table="pipeline_requests" column="submitted_by" value={viewer.userId} />
    </>
  );
}
