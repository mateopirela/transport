'use client';

import { logisticsOwnerCopy } from '@transport/shared';
import { useActionState, useId } from 'react';

import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { Select } from '@/components/ui/select';
import type { FormState } from '@/lib/forms';
import { assignResponsibleAction } from '@/lib/logistics/responsible-actions';

const c = logisticsOwnerCopy.responsible;

export interface ResponsibleOption {
  userId: string;
  name: string;
}

/**
 * Who of Logística is in charge of the load (L3). A select with the active
 * team and a secondary button (the screen's primary belongs to the quote).
 * If the person in charge left the team, they stay as the current choice.
 */
export function ResponsibleControl({
  loadId,
  current,
  options,
}: {
  loadId: string;
  current: ResponsibleOption | null;
  options: ResponsibleOption[];
}) {
  const id = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(assignResponsibleAction, {});
  const listed = current && options.some((o) => o.userId === current.userId);
  return (
    <form action={action} className="space-y-3" noValidate>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.message && <Notice tone="success">{state.message}</Notice>}
      <input type="hidden" name="loadId" value={loadId} />
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1 space-y-1.5">
          <Label htmlFor={`${id}-responsible`} className="block">
            {c.label}
          </Label>
          <Select
            id={`${id}-responsible`}
            name="responsibleId"
            defaultValue={current?.userId ?? ''}
          >
            <option value="">{c.none}</option>
            {current && !listed && (
              // Not disabled: a disabled option is left out of the form, and saving would clear the load.
              // The RPC refuses to keep a person who left; the screen then says so.
              <option value={current.userId}>
                {current.name} ({c.inactive})
              </option>
            )}
            {options.map((o) => (
              <option key={o.userId} value={o.userId}>
                {o.name}
              </option>
            ))}
          </Select>
        </div>
        <Button type="submit" variant="secondary" loading={pending}>
          {c.save}
        </Button>
      </div>
    </form>
  );
}
