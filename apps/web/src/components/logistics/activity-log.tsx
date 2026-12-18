import Link from 'next/link';

export type ActivityLogEntry = {
  id: string;
  occurredAt: string;
  actorName: string;
  action: string;
  tripId: string | null;
  tripReference: string | null;
  detail: string | null;
};

export type ActivityLogFilters = {
  actorId?: string;
  action?: string;
  tripId?: string;
};

export type ActivityLogOption = {
  value: string;
  label: string;
};

export type ActivityLogLabels = {
  title: string;
  filterActor: string;
  filterAction: string;
  filterTrip: string;
  allOption: string;
  apply: string;
  clear: string;
  columnDate: string;
  columnActor: string;
  columnAction: string;
  columnTrip: string;
  columnDetail: string;
  empty: string;
  previous: string;
  next: string;
  page: string;
};

export type ActivityLogProps = {
  entries: ActivityLogEntry[];
  filters: ActivityLogFilters;
  actorOptions: ActivityLogOption[];
  actionOptions: ActivityLogOption[];
  page: number;
  hasNextPage: boolean;
  basePath: string;
  labels: ActivityLogLabels;
  tripHrefBase?: string;
};

const dateFormatter = new Intl.DateTimeFormat('es-MX', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return dateFormatter.format(date);
}

function buildHref(
  basePath: string,
  filters: ActivityLogFilters,
  page: number,
): string {
  const params = new URLSearchParams();
  if (filters.actorId) params.set('actor', filters.actorId);
  if (filters.action) params.set('action', filters.action);
  if (filters.tripId) params.set('trip', filters.tripId);
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  return query ? `${basePath}?${query}` : basePath;
}

export function ActivityLog({
  entries,
  filters,
  actorOptions,
  actionOptions,
  page,
  hasNextPage,
  basePath,
  labels,
  tripHrefBase = '/logistica/viajes',
}: ActivityLogProps) {
  const hasPrevious = page > 1;

  return (
    <section aria-labelledby="activity-log-title" className="space-y-4">
      <h2 id="activity-log-title" className="text-lg font-semibold">
        {labels.title}
      </h2>

      <form
        method="get"
        action={basePath}
        className="flex flex-wrap items-end gap-3"
      >
        <label className="flex flex-col gap-1 text-sm">
          <span>{labels.filterActor}</span>
          <select
            name="actor"
            defaultValue={filters.actorId ?? ''}
            className="rounded border px-2 py-1"
          >
            <option value="">{labels.allOption}</option>
            {actorOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-sm">
          <span>{labels.filterAction}</span>
          <select
            name="action"
            defaultValue={filters.action ?? ''}
            className="rounded border px-2 py-1"
          >
            <option value="">{labels.allOption}</option>
            {actionOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-sm">
          <span>{labels.filterTrip}</span>
          <input
            type="text"
            name="trip"
            defaultValue={filters.tripId ?? ''}
            className="rounded border px-2 py-1"
          />
        </label>

        <button
          type="submit"
          className="rounded bg-black px-3 py-1 text-sm text-white"
        >
          {labels.apply}
        </button>
        <Link href={basePath} className="px-3 py-1 text-sm underline">
          {labels.clear}
        </Link>
      </form>

      {entries.length === 0 ? (
        <p className="text-sm text-gray-600">{labels.empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b">
                <th scope="col" className="px-2 py-2 font-medium">
                  {labels.columnDate}
                </th>
                <th scope="col" className="px-2 py-2 font-medium">
                  {labels.columnActor}
                </th>
                <th scope="col" className="px-2 py-2 font-medium">
                  {labels.columnAction}
                </th>
                <th scope="col" className="px-2 py-2 font-medium">
                  {labels.columnTrip}
                </th>
                <th scope="col" className="px-2 py-2 font-medium">
                  {labels.columnDetail}
                </th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.id} className="border-b align-top">
                  <td className="whitespace-nowrap px-2 py-2">
                    <time dateTime={entry.occurredAt}>
                      {formatDate(entry.occurredAt)}
                    </time>
                  </td>
                  <td className="px-2 py-2">{entry.actorName}</td>
                  <td className="px-2 py-2">{entry.action}</td>
                  <td className="px-2 py-2">
                    {entry.tripId ? (
                      <Link
                        href={`${tripHrefBase}/${entry.tripId}`}
                        className="underline"
                      >
                        {entry.tripReference ?? entry.tripId}
                      </Link>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-2 py-2">{entry.detail ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <nav
        aria-label={labels.title}
        className="flex items-center justify-between text-sm"
      >
        {hasPrevious ? (
          <Link
            href={buildHref(basePath, filters, page - 1)}
            className="underline"
          >
            {labels.previous}
          </Link>
        ) : (
          <span aria-hidden="true" />
        )}
        <span>
          {labels.page} {page}
        </span>
        {hasNextPage ? (
          <Link
            href={buildHref(basePath, filters, page + 1)}
            className="underline"
          >
            {labels.next}
          </Link>
        ) : (
          <span aria-hidden="true" />
        )}
      </nav>
    </section>
  );
}