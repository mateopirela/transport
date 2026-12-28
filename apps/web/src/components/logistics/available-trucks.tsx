import {
  formatDateTime,
  logisticsTrucksCopy,
  unitTypeLabels,
  UNIT_TYPES,
  vehicleKindLabels,
} from '@transport/shared';
import Link from 'next/link';

import { Pager } from '@/components/pager';
import { Button, buttonVariants } from '@/components/ui/button';
import { Empty } from '@/components/ui/empty';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import { withParams } from '@/lib/pagination';
import { paths } from '@/lib/routing';
import type { TruckFilters } from '@/lib/logistics/trucks';
import {
  hasTruckFilters,
  TRUCKS_PAGE_SIZE,
  TRUCKS_VIEW,
  truckFilterParams,
} from '@/lib/logistics/trucks';
import type { AvailableTruck } from '@/lib/logistics/trucks-query';

const c = logisticsTrucksCopy;

/**
 * The trucks the carriers marked as free (L6), inside Cargas: a plain GET form
 * for the filters (a filtered list is a link), then the table. Read only: it
 * shows no plate, operator or exact point, and nothing here assigns or contacts
 * a unit.
 */
export function AvailableTrucks({
  filters,
  rows,
  total,
  page,
}: {
  filters: TruckFilters;
  rows: readonly AvailableTruck[];
  total: number;
  page: number;
}) {
  const current = truckFilterParams(filters);
  const active = hasTruckFilters(filters);
  const base = { vista: TRUCKS_VIEW };
  return (
    <>
      <form
        // A new key per set of filters: "Quitar filtros" is a link, and the inputs keep their own text.
        key={JSON.stringify(current)}
        method="get"
        action={paths.logisticsLoads}
        aria-label={c.filters.label}
        className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        <input type="hidden" name="vista" value={TRUCKS_VIEW} />
        <Field label={c.filters.unitType} htmlFor="filter-unit-type">
          <Select id="filter-unit-type" name="tipo" defaultValue={filters.unitType ?? ''}>
            <option value="">{c.filters.unitTypeAll}</option>
            {UNIT_TYPES.map((type) => (
              <option key={type} value={type}>
                {unitTypeLabels[type]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={c.filters.location} htmlFor="filter-location">
          <Input
            id="filter-location"
            name="ubicacion"
            defaultValue={filters.location ?? ''}
            placeholder={c.filters.locationPlaceholder}
            maxLength={100}
          />
        </Field>
        <div className="flex items-end gap-3">
          <Button type="submit" variant="secondary">
            {c.filters.apply}
          </Button>
          {active && (
            <Link
              href={withParams(paths.logisticsLoads, base, {})}
              className={buttonVariants({ variant: 'link' })}
            >
              {c.filters.clear}
            </Link>
          )}
        </div>
      </form>
      {rows.length === 0 ? (
        page === 1 ? (
          <Empty title={active ? c.emptyFiltered : c.empty} />
        ) : null
      ) : (
        <Table
          cards
          headers={[
            c.columns.company,
            c.columns.unit,
            c.columns.type,
            { label: c.columns.capacity, align: 'right' },
            c.columns.location,
            c.columns.availableFrom,
          ]}
        >
          {rows.map((truck, index) => (
            <TableRow key={`${truck.companyName}-${truck.availableFrom}-${index}`}>
              <TableCell label={c.columns.company} primary>
                {truck.companyName}
              </TableCell>
              <TableCell label={c.columns.unit}>{vehicleKindLabels[truck.kind]}</TableCell>
              <TableCell label={c.columns.type}>
                {truck.unitType ? unitTypeLabels[truck.unitType] : c.noCapacity}
              </TableCell>
              <TableCell label={c.columns.capacity} numeric>
                {truck.capacityKg === null ? c.noCapacity : c.capacity(truck.capacityKg)}
              </TableCell>
              <TableCell label={c.columns.location}>
                {truck.city}, {truck.state}
              </TableCell>
              <TableCell label={c.columns.availableFrom}>
                {formatDateTime(truck.availableFrom)}
              </TableCell>
            </TableRow>
          ))}
        </Table>
      )}
      <div className="mt-4">
        <Pager
          page={page}
          pageSize={TRUCKS_PAGE_SIZE}
          shown={rows.length}
          total={total}
          href={(n) => withParams(paths.logisticsLoads, { ...base, ...current }, { p: n })}
        />
      </div>
    </>
  );
}
