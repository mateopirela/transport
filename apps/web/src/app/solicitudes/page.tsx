import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { RequestForm } from '@/components/pipeline/request-form';
import { Pager } from '@/components/pager';
import { RealtimeRefresh } from '@/components/realtime/realtime-refresh';
import { Notice } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { pipelineCopy } from '@/lib/pipeline/copy';
import { listClientRequests } from '@/lib/pipeline/queries';
import { parsePage, withParams } from '@/lib/pagination';
import { requireAccess } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';

import { RequestList } from './request-list';

export const metadata: Metadata = { title: pipelineCopy.title };

const PAGE_SIZE = 20;

export default async function SolicitudesPage({ searchParams }: PageProps<'/solicitudes'>) {
  const page = parsePage((await searchParams).page);
  const viewer = await requireAccess('/solicitudes');
  const supabase = await createClient();

  if (!supabase) notFound();
  const { rows, total, error } = await listClientRequests(supabase, viewer.userId, {
    page,
    perPage: PAGE_SIZE,
  });

  return (
    <>
      <PageHeader title={pipelineCopy.title} description={pipelineCopy.description} />

      <div className="space-y-8">
        <Panel title={pipelineCopy.newRequest.title}>
          <RequestForm className="px-5 py-5" />
        </Panel>

        <Panel title={pipelineCopy.list.title}>
          {error ? (
            <div className="px-5 py-5">
              <Notice tone="error">{pipelineCopy.api.listFailed}</Notice>
            </div>
          ) : (
            <>
              <RequestList rows={rows} />
              <div className="px-5 py-3 empty:hidden">
                <Pager
                  page={page}
                  pageSize={PAGE_SIZE}
                  shown={rows.length}
                  total={total}
                  href={(n) => withParams('/solicitudes', {}, { page: n > 1 ? n : undefined })}
                />
              </div>
            </>
          )}
        </Panel>
      </div>
      <RealtimeRefresh table="pipeline_requests" column="submitted_by" value={viewer.userId} />
    </>
  );
}
