import Link from 'next/link';

import { logisticsCopy } from '@transport/shared';

import { requireLogisticsFeature } from '@/lib/logistics/context';
import { createClient } from '@/lib/supabase/server';

type PartyKind = 'clientes' | 'transportistas';
type DocStatus = 'verified' | 'pending' | 'expired' | 'missing';

interface DirectoryRow {
  id: string;
  name: string;
  phone: string | null;
  documents_status: DocStatus | null;
}

interface SearchParams {
  tipo?: string;
  q?: string;
  docs?: string;
}

const DOC_STATUSES: readonly DocStatus[] = ['verified', 'pending', 'expired', 'missing'];

const TABLE_BY_KIND: Record<PartyKind, string> = {
  clientes: 'shipper_directory',
  transportistas: 'carrier_directory',
};

function parseKind(value: string | undefined): PartyKind {
  return value === 'transportistas' ? 'transportistas' : 'clientes';
}

function parseDocStatus(value: string | undefined): DocStatus | null {
  return DOC_STATUSES.find((status) => status === value) ?? null;
}

// Strip characters that have meaning in PostgREST filter syntax.
function sanitizeSearch(value: string | undefined): string {
  return (value ?? '').replace(/[%,()*\\]/g, ' ').trim().slice(0, 80);
}

async function loadDirectory(
  kind: PartyKind,
  search: string,
  docs: DocStatus | null,
): Promise<{ rows: DirectoryRow[]; failed: boolean }> {
  const supabase = await createClient();
  let query = supabase
    .from(TABLE_BY_KIND[kind])
    .select('id, name, phone, documents_status')
    .order('name', { ascending: true })
    .limit(100);

  if (search) query = query.ilike('name', `%${search}%`);
  if (docs) query = query.eq('documents_status', docs);

  const { data, error } = await query;
  if (error) return { rows: [], failed: true };
  return { rows: (data ?? []) as DirectoryRow[], failed: false };
}

export default async function DirectoryPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await requireLogisticsFeature('directory.view');

  const params = await searchParams;
  const copy = logisticsCopy.directory;
  const kind = parseKind(params.tipo);
  const search = sanitizeSearch(params.q);
  const docs = parseDocStatus(params.docs);

  const { rows, failed } = await loadDirectory(kind, search, docs);

  return (
    <main className="space-y-6 p-4">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">{copy.title}</h1>
        <p className="text-sm text-muted-foreground">{copy.subtitle}</p>
      </header>

      <nav aria-label={copy.kindLabel} className="flex gap-2">
        {(['clientes', 'transportistas'] as const).map((option) => (
          <Link
            key={option}
            href={`/logistica/directorio?tipo=${option}`}
            aria-current={kind === option ? 'page' : undefined}
            className={
              kind === option
                ? 'rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground'
                : 'rounded-md border px-3 py-1.5 text-sm'
            }
          >
            {copy.kinds[option]}
          </Link>
        ))}
      </nav>

      <form method="get" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="tipo" value={kind} />
        <label className="flex flex-col gap-1 text-sm">
          {copy.searchLabel}
          <input
            type="search"
            name="q"
            defaultValue={search}
            placeholder={copy.searchPlaceholder}
            className="rounded-md border px-3 py-1.5"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {copy.documentsFilterLabel}
          <select
            name="docs"
            defaultValue={docs ?? ''}
            className="rounded-md border px-3 py-1.5"
          >
            <option value="">{copy.allStatuses}</option>
            {DOC_STATUSES.map((status) => (
              <option key={status} value={status}>
                {copy.documentStatus[status]}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="rounded-md border px-3 py-1.5 text-sm">
          {copy.applyFilters}
        </button>
      </form>

      {failed ? (
        <p role="alert" className="text-sm text-destructive">
          {copy.loadError}
        </p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{copy.empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b">
                <th className="py-2 pr-4 font-medium">{copy.columns.name}</th>
                <th className="py-2 pr-4 font-medium">{copy.columns.phone}</th>
                <th className="py-2 pr-4 font-medium">{copy.columns.documents}</th>
                <th className="py-2 font-medium">{copy.columns.history}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-b">
                  <td className="py-2 pr-4">{row.name}</td>
                  <td className="py-2 pr-4">{row.phone ?? '—'}</td>
                  <td className="py-2 pr-4">
                    {copy.documentStatus[row.documents_status ?? 'missing']}
                  </td>
                  <td className="py-2">
                    <Link
                      href={`/logistica/viajes?${kind === 'clientes' ? 'cliente' : 'transportista'}=${encodeURIComponent(row.id)}`}
                      className="underline"
                    >
                      {copy.viewHistory}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}