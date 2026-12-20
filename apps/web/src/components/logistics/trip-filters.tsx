import {
  logisticsTripsCopy,
  logisticsTripViewStatuses,
  TRIP_STATUSES,
  tripStatusLabels,
  type LogisticsTripFilters,
} from '@transport/shared';
import Link from 'next/link';

import { Button, buttonVariants } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Search } from '@/components/ui/search';
import { Select } from '@/components/ui/select';

const c = logisticsTripsCopy;

/**
 * GET form of the list of trips of Logística (L7): the status of the view, a
 * search (city, client, carrier or plates) and the two flags. The view is
 * kept in a hidden field; "Quitar filtros" goes back to the view without them.
 */
export function TripFilters({
  action,
  filters,
  viewParam,
  count,
}: {
  action: string;
  filters: LogisticsTripFilters;
  /** The `vista` value of the current view, if it is not the default one. */
  viewParam?: string;
  count: string;
}) {
  const statuses = logisticsTripViewStatuses(filters.view, TRIP_STATUSES);
  const filtered = filters.status || filters.withOpenIncidents || filters.delayed || filters.search;
  const clearHref = viewParam ? `${action}?vista=${viewParam}` : action;
  return (
    <form
      action={action}
      className="mb-6 flex flex-wrap items-end gap-x-3 gap-y-4 border-b pb-6"
      role="search"
    >
      {viewParam && <input type="hidden" name="vista" value={viewParam} />}
      <div className="grid gap-2">
        <Label htmlFor="filter-status">{c.filters.status}</Label>
        <Select
          id="filter-status"
          name="estado"
          defaultValue={filters.status ?? ''}
          className="w-56 max-w-full"
        >
          <option value="">{c.filters.allStatuses}</option>
          {statuses.map((status) => (
            <option key={status} value={status}>
              {tripStatusLabels[status]}
            </option>
          ))}
        </Select>
      </div>
      <div className="grid min-w-56 flex-1 gap-2 sm:max-w-sm">
        <Label htmlFor="filter-search">{c.filters.search}</Label>
        <Search
          id="filter-search"
          name="q"
          defaultValue={filters.search ?? ''}
          placeholder={c.filters.searchPlaceholder}
          maxLength={100}
        />
      </div>
      <label className="flex h-control cursor-pointer items-center gap-2 text-callout text-text">
        <input
          type="checkbox"
          name="incidencias"
          value="1"
          defaultChecked={filters.withOpenIncidents}
          className="size-4 shrink-0 accent-accent"
        />
        {c.filters.withIncidents}
      </label>
      <label className="flex h-control cursor-pointer items-center gap-2 text-callout text-text">
        <input
          type="checkbox"
          name="retraso"
          value="1"
          defaultChecked={filters.delayed}
          className="size-4 shrink-0 accent-accent"
        />
        {c.filters.delayed}
      </label>
      <Button type="submit" variant="secondary">
        {c.filters.apply}
      </Button>
      {filtered && (
        <Link href={clearHref} className={buttonVariants({ variant: 'plain' })}>
          {c.filters.clear}
        </Link>
      )}
      <p className="flex h-control items-center text-footnote text-text-dim tabular-nums sm:ml-auto">
        {count}
      </p>
    </form>
  );
}
