import {
  APP_LOCALE,
  carrierWebCopy,
  CITY_PRESETS,
  formatDate,
  loadMatchingCopy,
  UNIT_TYPES,
  unitTypeLabels,
} from '@transport/shared';
import { PackageSearch } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { BrokeredTag } from '@/components/carrier/brokered-badge';
import { loadRoute } from '@/components/carrier/load-details';
import { textLink } from '@/components/page-section';
import { Pager } from '@/components/pager';
import { Button, buttonVariants } from '@/components/ui/button';
import { Empty } from '@/components/ui/empty';
import { Label } from '@/components/ui/label';
import { Money } from '@/components/ui/money';
import { PageHeader } from '@/components/ui/page-header';
import { Select } from '@/components/ui/select';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import { Tag } from '@/components/ui/tag';
import { carrierContext } from '@/lib/carrier/context';
import {
  hasLoadFilters,
  LOAD_FILTER_PARAMS,
  loadFilterParams,
  parseLoadFilters,
} from '@/lib/carrier/filters';
import { CARRIER_PAGE_SIZE, missingLoadData, searchLoads } from '@/lib/carrier/loads';
import { parsePage, withParams } from '@/lib/pagination';
import { carrierLoadPath, paths } from '@/lib/routing';

const c = carrierWebCopy.loads;
const m = loadMatchingCopy.carrier;
const kg = new Intl.NumberFormat(APP_LOCALE, { maximumFractionDigits: 0 });

export const metadata: Metadata = { title: c.title };

/** One filter of the bar: its label over a select. */
function FilterSelect({
  id,
  label,
  name,
  value,
  options,
}: {
  id: string;
  label: string;
  name: string;
  value: string;
  options: readonly { value: string; label: string }[];
}) {
  return (
    <div className="grid min-w-0 gap-1.5 sm:w-56">
      <Label htmlFor={id}>{label}</Label>
      <Select id={id} name={name} defaultValue={value}>
        <option value="">{c.filters.any}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </div>
  );
}

const CITIES = CITY_PRESETS.map((city) => ({
  value: city.id,
  label: `${city.city}, ${city.state}`,
}));
const TYPES = UNIT_TYPES.map((type) => ({ value: type, label: unitTypeLabels[type] }));

/**
 * Open loads with filters by origin, destination and unit type (G10a; B19 on
 * the app), as a table (docs/plan-fulmis.md §1.5): the filters on top, the
 * proposed freight standing out on the right, each row a card on a phone.
 */
export default async function CarrierLoadsPage({
  searchParams,
}: PageProps<'/transportista/cargas'>) {
  const { supabase } = await carrierContext(paths.carrierLoads);
  const params = await searchParams;
  const filters = parseLoadFilters(params);
  const page = parsePage(params.p);
  const current = { ...loadFilterParams(filters), p: String(page) };
  const { rows, total } = await searchLoads(supabase, filters, page);
  const incomplete = await missingLoadData(
    supabase,
    rows.map((load) => load.id),
  );
  const filtered = hasLoadFilters(filters);
  const clear = (
    <Link href={paths.carrierLoads} className={buttonVariants({ variant: 'plain' })}>
      {c.filters.clear}
    </Link>
  );

  return (
    <>
      <PageHeader title={c.title} description={c.description} />

      <form
        action={paths.carrierLoads}
        className="mb-6 flex flex-col gap-3 border bg-cell p-4 sm:flex-row sm:flex-wrap sm:items-end"
        role="search"
      >
        <FilterSelect
          id="filter-origin"
          label={c.filters.origin}
          name={LOAD_FILTER_PARAMS.origin}
          value={filters.origin?.id ?? ''}
          options={CITIES}
        />
        <FilterSelect
          id="filter-destination"
          label={c.filters.destination}
          name={LOAD_FILTER_PARAMS.destination}
          value={filters.destination?.id ?? ''}
          options={CITIES}
        />
        <FilterSelect
          id="filter-unit-type"
          label={c.filters.unitType}
          name={LOAD_FILTER_PARAMS.unitType}
          value={filters.unitType ?? ''}
          options={TYPES}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="secondary">
            {c.filters.apply}
          </Button>
          {filtered && clear}
        </div>
      </form>

      {rows.length === 0 ? (
        total === 0 && (
          <Empty
            icon={PackageSearch}
            title={filtered ? c.empty : c.emptyAll}
            description={m.onlyMatching}
            action={
              <>
                {filtered && clear}
                <Link
                  href={paths.carrierUnits}
                  className={buttonVariants({ variant: 'secondary' })}
                >
                  {m.fleet}
                </Link>
              </>
            }
          />
        )
      ) : (
        <>
          <p className="mb-3 text-label text-text-dim">{c.results(total)}</p>
          <Table
            cards
            headers={[
              c.columns.route,
              c.columns.pickup,
              c.columns.unit,
              { label: c.columns.weight, align: 'right' },
              { label: c.columns.price, align: 'right' },
              { label: c.open, srOnly: true },
            ]}
          >
            {rows.map((load) => (
              <TableRow key={load.id}>
                <TableCell primary>
                  <span className="flex flex-wrap items-center gap-2">
                    <span>{loadRoute(load)}</span>
                    {load.status === 'negotiating' && <Tag tone="progress">{c.negotiating}</Tag>}
                    {load.brokered && <BrokeredTag />}
                    {incomplete.has(load.id) && <Tag tone="pending">{m.tag}</Tag>}
                  </span>
                </TableCell>
                <TableCell label={c.columns.pickup} className="text-meta whitespace-nowrap">
                  {formatDate(load.pickup_window_start)}
                </TableCell>
                <TableCell label={c.columns.unit}>{unitTypeLabels[load.unit_type]}</TableCell>
                <TableCell label={c.columns.weight} numeric className="font-normal">
                  {c.weight(kg.format(load.weight_kg))}
                </TableCell>
                <TableCell label={c.columns.price} numeric>
                  <Money cents={load.proposed_price_cents} className="text-headline" />
                </TableCell>
                <TableCell action>
                  <Link href={carrierLoadPath(load.id)} className={textLink}>
                    {c.open}
                  </Link>
                </TableCell>
              </TableRow>
            ))}
          </Table>
        </>
      )}
      <div className="mt-4">
        <Pager
          page={page}
          pageSize={CARRIER_PAGE_SIZE}
          shown={rows.length}
          total={total}
          href={(n) => withParams(paths.carrierLoads, current, { p: n })}
        />
      </div>
    </>
  );
}
