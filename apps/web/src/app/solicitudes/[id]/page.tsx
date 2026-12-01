import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';

import { RealtimeRefresh } from '@/components/realtime/realtime-refresh';
import { PageHeader } from '@/components/ui/page-header';
import { Pill } from '@/components/ui/pill';
import { pipelineCopy, statusTone } from '@/lib/pipeline/copy';
import { getClientRequest, getClientRequestSteps } from '@/lib/pipeline/queries';
import { requireAccess } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';

import { RequestDetail } from './request-detail';

const c = pipelineCopy;

export const metadata: Metadata = { title: c.detail.description };

function titleTruncate(text: string, maxLen = 60): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen).trimEnd() + '…';
}

export default async function RequestDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireAccess(`/solicitudes/${id}`);
  const supabase = await createClient();

  if (!supabase) notFound();

  const [request, steps] = await Promise.all([
    getClientRequest(supabase, id),
    getClientRequestSteps(supabase, id),
  ]);

  if (!request) notFound();

  return (
    <>
      <PageHeader
        eyebrow={
          <Link
            href="/solicitudes"
            className="inline-flex items-center gap-1 rounded-sm text-label text-text-dim hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text"
          >
            <ArrowLeft aria-hidden className="size-3.5" />
            {c.detail.back}
          </Link>
        }
        title={titleTruncate(request.description)}
        status={<Pill tone={statusTone(request.status)}>{c.status[request.status]}</Pill>}
        description={new Date(request.created_at).toLocaleDateString('es-MX', {
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        })}
      />

      <RequestDetail request={request} steps={steps} />
      <RealtimeRefresh table="pipeline_requests" column="id" value={request.id} />
      <RealtimeRefresh table="pipeline_steps" column="request_id" value={request.id} />
    </>
  );
}
