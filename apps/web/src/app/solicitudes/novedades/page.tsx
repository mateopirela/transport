import { formatDate, pipelineCopy } from '@transport/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Pager } from '@/components/pager';
import { Empty } from '@/components/ui/empty';
import { Notice } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { parsePage, withParams } from '@/lib/pagination';
import { listChangelog } from '@/lib/pipeline/queries';
import { requireAccess } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';

const c = pipelineCopy.changelog;
const PAGE_SIZE = 20;

export const metadata: Metadata = { title: c.title };

/** Novedades (P3): every change integrated from a request, for every account. */
export default async function ChangelogPage({ searchParams }: PageProps<'/solicitudes/novedades'>) {
  await requireAccess('/solicitudes/novedades');
  const page = parsePage((await searchParams).page);
  const supabase = await createClient();
  if (!supabase) notFound();
  const { entries, total, error } = await listChangelog(supabase, { page, perPage: PAGE_SIZE });

  return (
    <>
      <PageHeader title={c.title} description={c.description} />
      {error ? (
        <Notice tone="error">{c.loadFailed}</Notice>
      ) : entries.length === 0 && page === 1 ? (
        <Empty title={c.empty} description={c.emptyHelp} />
      ) : (
        <Panel title={c.listTitle}>
          <ol className="divide-y divide-separator">
            {entries.map((entry, i) => {
              const [headline, ...rest] = entry.summary.trim().split('\n');
              const body = rest.join('\n').trim();
              return (
                <li
                  key={`${entry.mergedAt}-${i}`}
                  className="flex flex-col gap-1 px-5 py-4 sm:flex-row sm:gap-6"
                >
                  <time
                    dateTime={entry.mergedAt}
                    className="shrink-0 text-footnote text-text-dim tabular-nums sm:w-28"
                  >
                    {formatDate(entry.mergedAt)}
                  </time>
                  <div className="space-y-1">
                    <p className="text-body font-semibold text-text">{headline}</p>
                    {body && (
                      <p className="whitespace-pre-wrap text-subhead text-text-dim">{body}</p>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          <div className="px-5 py-3 empty:hidden">
            <Pager
              page={page}
              pageSize={PAGE_SIZE}
              shown={entries.length}
              total={total}
              href={(n) =>
                withParams('/solicitudes/novedades', {}, { page: n > 1 ? n : undefined })
              }
            />
          </div>
        </Panel>
      )}
    </>
  );
}
