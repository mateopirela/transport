import { logisticsLoadsCopy } from '@transport/shared';
import Link from 'next/link';

import { Button, buttonVariants } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import {
  logisticsLoadFilterParams,
  NO_RESPONSIBLE,
  type LogisticsLoadFilters,
} from '@/lib/logistics/load-filters';
import { paths } from '@/lib/routing';

const c = logisticsLoadsCopy.filters;

/**
 * The filters of Cargas (L4, Q5): a plain GET form, so a filtered list is a link
 * that can be shared and the back button works. The stage (Segmented above)
 * travels as a hidden field; applying resets the page. A secondary button: the
 * tab's own actions are in each load.
 */
export function LoadFilters({
  filters,
  responsibles,
  active,
}: {
  filters: LogisticsLoadFilters;
  /** People a load can be in charge of (name by id); null when the caller cannot list them. */
  responsibles: readonly { userId: string; name: string }[] | null;
  /** Whether any filter is set, to offer clearing them. */
  active: boolean;
}) {
  return (
    <form
      // A new key per set of filters: "Quitar filtros" is a link, and the inputs, which hold their own text, would keep the old values.
      key={JSON.stringify(logisticsLoadFilterParams(filters))}
      method="get"
      action={paths.logisticsLoads}
      aria-label={c.label}
      className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
    >
      {filters.stage && <input type="hidden" name="etapa" value={filters.stage} />}
      <Field label={c.shipper} htmlFor="filter-shipper">
        <Input
          id="filter-shipper"
          name="cliente"
          defaultValue={filters.shipper ?? ''}
          placeholder={c.shipperPlaceholder}
          maxLength={100}
        />
      </Field>
      {responsibles && (
        <Field label={c.responsible} htmlFor="filter-responsible">
          <Select
            id="filter-responsible"
            name="responsable"
            defaultValue={filters.responsible ?? ''}
          >
            <option value="">{c.responsibleAll}</option>
            <option value={NO_RESPONSIBLE}>{c.responsibleNone}</option>
            {responsibles.map((person) => (
              <option key={person.userId} value={person.userId}>
                {person.name}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field label={c.origin} htmlFor="filter-origin">
        <Input
          id="filter-origin"
          name="origen"
          defaultValue={filters.origin ?? ''}
          placeholder={c.originPlaceholder}
          maxLength={100}
        />
      </Field>
      <Field label={c.destination} htmlFor="filter-destination">
        <Input
          id="filter-destination"
          name="destino"
          defaultValue={filters.destination ?? ''}
          placeholder={c.destinationPlaceholder}
          maxLength={100}
        />
      </Field>
      <div className="grid grid-cols-2 gap-4 sm:contents">
        <Field label={c.from} htmlFor="filter-from">
          <Input id="filter-from" name="desde" type="date" defaultValue={filters.from ?? ''} />
        </Field>
        <Field label={c.to} htmlFor="filter-to">
          <Input id="filter-to" name="hasta" type="date" defaultValue={filters.to ?? ''} />
        </Field>
      </div>
      <div className="flex flex-wrap items-end gap-3 sm:col-span-2">
        <label className="flex h-control cursor-pointer items-center gap-2 text-callout text-text">
          <input
            type="checkbox"
            name="urgente"
            value="1"
            defaultChecked={filters.urgent}
            className="size-4 shrink-0 accent-accent"
          />
          {c.urgent}
        </label>
        <Button type="submit" variant="secondary">
          {c.apply}
        </Button>
        {active && (
          <Link
            href={
              filters.stage
                ? `${paths.logisticsLoads}?etapa=${filters.stage}`
                : paths.logisticsLoads
            }
            className={buttonVariants({ variant: 'link' })}
          >
            {c.clear}
          </Link>
        )}
      </div>
    </form>
  );
}
