import Link from 'next/link';
import { logisticsDirectoryCopy as copy } from '@transport/shared';

import { DirectoryTable } from '@/components/logistics/directory-table';
import { InviteAccountDialog } from '@/components/logistics/invite-account-dialog';
import { listDirectory, listReviewQueue } from '@/lib/logistics/directory';

export const dynamic = 'force-dynamic';

const KINDS = ['client', 'carrier', 'vehicle', 'operator'] as const;
type Kind = (typeof KINDS)[number];

const STATUS_FILTERS = ['all', 'pending', 'verified', 'rejected'] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number];

type SearchParams = {
  kind?: string | string[];
  q?: string | string[];
  status?: string | string[];
  page?: string | string[];
};

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function parseKind(value: string | undefined): Kind {
  return (KINDS as readonly string[]).includes(value ?? '') ? (value as Kind) : 'client';
}

function parseStatus(value: string | undefined): StatusFilter {
  return (STATUS_FILTERS as readonly string[]).includes(value ?? '')
    ? (value as StatusFilter)
    : 'all';
}

function parsePage(value: string | undefined): number {
  const n = Number.parseInt(value ?? '1', 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

function tabHref(kind: Kind): string {
  return `/logistica/directorio?kind=${kind}`;
}

export default async function LogisticsDirectoryPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const kind = parseKind(first(params.kind));
  const status = parseStatus(first(params.status));
  const query = (first(params.q) ?? '').trim();
  const page = parsePage(first(params.page));

  const [directory, queue] = await Promise.all([
    listDirectory({ kind, query, status, page }),
    listReviewQueue(),
  ]);

  const pendingByKind = new Map<string, number>();
  for (const item of queue) {
    pendingByKind.set(item.entityKind, (pendingByKind.get(item.entityKind) ?? 0) + 1);
  }

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{copy.title}</h1>
        <InviteAccountDialog />
      </header>

      <section aria-labelledby="review-queue-title" className="space-y-3">
        <h2 id="review-queue-title" className="text-lg font-medium">
          {copy.queue.title}
          {queue.length > 0 ? (
            <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-sm text-amber-800">
              {queue.length}
            </span>
          ) : null}
        </h2>
        {queue.length === 0 ? (
          <p className="text-sm text-neutral-600">{copy.queue.empty}</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {queue.map((item) => (
              <li key={item.documentId}>
                <Link
                  href={`/logistica/directorio/${item.entityKind}/${item.entityId}`}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-neutral-50"
                >
                  <span className="font-medium">{item.entityName}</span>
                  <span className="text-sm text-neutral-600">{item.documentLabel}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label={copy.title} className="space-y-4">
        <nav aria-label={copy.title} className="flex flex-wrap gap-2 border-b">
          {KINDS.map((k) => {
            const active = k === kind;
            const pending = pendingByKind.get(k) ?? 0;
            return (
              <Link
                key={k}
                href={tabHref(k)}
                aria-current={active ? 'page' : undefined}
                className={
                  active
                    ? 'border-b-2 border-black px-3 py-2 text-sm font-medium'
                    : 'px-3 py-2 text-sm text-neutral-600 hover:text-black'
                }
              >
                {copy.tabs[k]}
                {pending > 0 ? (
                  <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">
                    {pending}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </nav>

        <form method="get" className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="kind" value={kind} />
          <label className="flex flex-col gap-1 text-sm">
            <span className="sr-only">{copy.filters.searchLabel}</span>
            <input
              type="search"
              name="q"
              defaultValue={query}
              placeholder={copy.filters.searchPlaceholder}
              className="rounded-md border px-3 py-2"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="sr-only">{copy.filters.statusLabel}</span>
            <select name="status" defaultValue={status} className="rounded-md border px-3 py-2">
              {STATUS_FILTERS.map((s) => (
                <option key={s} value={s}>
                  {copy.filters.status[s]}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="rounded-md border px-4 py-2 text-sm font-medium">
            {copy.filters.apply}
          </button>
        </form>

        <DirectoryTable kind={kind} rows={directory.rows} />

        {directory.total > directory.pageSize ? (
          <div className="flex items-center justify-between text-sm">
            {page > 1 ? (
              <Link
                href={`/logistica/directorio?kind=${kind}&status=${status}&q=${encodeURIComponent(query)}&page=${page - 1}`}
                className="underline"
              >
                {copy.pagination.previous}
              </Link>
            ) : (
              <span />
            )}
            {page * directory.pageSize < directory.total ? (
              <Link
                href={`/logistica/directorio?kind=${kind}&status=${status}&q=${encodeURIComponent(query)}&page=${page + 1}`}
                className="underline"
              >
                {copy.pagination.next}
              </Link>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}