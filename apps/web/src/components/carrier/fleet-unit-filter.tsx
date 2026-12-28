'use client';

import { adjustmentsWebCopy, managerCompanyCopy } from '@transport/shared';
import { useRef } from 'react';

import { Button } from '@/components/ui/button';
import { focusRing } from '@/components/ui/variants';
import { FLEET_UNIT_PARAM, type BusinessUnitOption } from '@/lib/carrier/business-units';
import { cn } from '@/lib/utils';

const c = managerCompanyCopy.fleetSections;

/**
 * The business unit filter of Flota (T2, D19-E2): it replaces the picker of
 * the top bar and narrows only the list it sits on. The choice lives in the
 * URL (`?unidad=<id>`), never in a cookie: a plain GET form, so it works
 * without JavaScript; changing the select submits it. Shown only when there
 * is something to choose (two or more business units the viewer operates).
 */
export function FleetUnitFilter({
  action,
  units,
  selectedId,
}: {
  /** The list the filter narrows (its path). */
  action: string;
  units: readonly BusinessUnitOption[];
  selectedId: string | null;
}) {
  const form = useRef<HTMLFormElement>(null);
  if (units.length < 2) return null;
  return (
    <form ref={form} action={action} method="get" className="flex items-center gap-2">
      <label htmlFor="fleet-business-unit" className="text-footnote text-text-dim">
        {c.filterLabel}
      </label>
      <select
        id="fleet-business-unit"
        name={FLEET_UNIT_PARAM}
        defaultValue={selectedId ?? ''}
        onChange={() => form.current?.requestSubmit()}
        className={cn(
          'h-8 max-w-56 cursor-pointer rounded-sm border border-control bg-cell px-3 text-footnote text-text',
          focusRing,
        )}
      >
        <option value="">{c.filterAll}</option>
        {units.map((unit) => (
          <option key={unit.id} value={unit.id}>
            {unit.name}
          </option>
        ))}
      </select>
      <Button type="submit" variant="plain" size="sm" className="sr-only focus:not-sr-only">
        {adjustmentsWebCopy.fleet.filterApply}
      </Button>
    </form>
  );
}
