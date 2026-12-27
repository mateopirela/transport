'use client';

import { fleetCopy, uiCopy } from '@transport/shared';
import { useActionState, useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Field, fieldHelpId } from '@/components/ui/field';
import { Notice } from '@/components/ui/notice';
import { Select } from '@/components/ui/select';
import { assignOperatorTruck } from '@/lib/carrier/fleet-actions';
import { NO_TRUCK, type FleetTruck } from '@/lib/carrier/fleet-forms';
import type { FormState } from '@/lib/forms';
import { submitWithoutReset } from '@/lib/submit-without-reset';

const t = fleetCopy.operators.truck;

interface OperatorTruckProps {
  operator: { id: string; name: string };
  /** What the operator drives today: usually one, or none. */
  trucks: readonly FleetTruck[];
  /** The active trucks of the operator's business unit. */
  options: readonly FleetTruck[];
}

/**
 * "Asignar camión" / "Cambiar camión" of an operator (Q2): a dialog with the
 * trucks of their business unit. Taking one that somebody else drives says who
 * and asks to confirm; assignOperatorTruck asks again.
 */
export function OperatorTruckForm({ operator, trucks, options }: OperatorTruckProps) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  return (
    <div className="space-y-1">
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (next) setMessage(null);
          setOpen(next);
        }}
      >
        <DialogTrigger asChild>
          <Button type="button" variant="secondary" size="sm">
            {trucks.length > 0 ? t.change : t.assign}
          </Button>
        </DialogTrigger>
        <DialogContent title={t.title(operator.name)} description={t.description}>
          {options.length === 0 && trucks.length === 0 ? (
            <p className="text-subhead text-text-dim">{t.empty}</p>
          ) : (
            <TruckChoice
              operator={operator}
              trucks={trucks}
              options={options}
              onSaved={(text) => {
                setMessage(text);
                setOpen(false);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      {message && <Notice tone="success">{message}</Notice>}
    </div>
  );
}

/** The form of the dialog. It mounts with it, so each time it opens it starts from what is saved. */
function TruckChoice({
  operator,
  trucks,
  options,
  onSaved,
}: OperatorTruckProps & { onSaved: (message: string) => void }) {
  const id = useId();
  // With several trucks (saved before Q2) none is assumed: the user picks the one that stays.
  const [choice, setChoice] = useState(trucks.length === 1 ? (trucks[0]?.id ?? '') : '');
  const [state, action, pending] = useActionState(
    async (previous: FormState, data: FormData): Promise<FormState> => {
      const next = await assignOperatorTruck(previous, data);
      if (next.message) onSaved(next.message);
      return next;
    },
    {},
  );
  const removing = choice === NO_TRUCK && trucks.length > 0;
  const chosen = options.find((truck) => truck.id === choice);
  // A truck that is no longer offered (archived or moved meanwhile) is not sent.
  const selected = removing || chosen ? choice : '';
  const holder = chosen?.holder && chosen.holder.id !== operator.id ? chosen.holder : null;
  const released = selected ? trucks.filter((truck) => truck.id !== selected) : [];
  const error = state.fieldErrors?.vehicleId;
  return (
    <form action={action} onSubmit={submitWithoutReset(action)} className="space-y-4" noValidate>
      <input type="hidden" name="operatorId" value={operator.id} />
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <Field label={t.label} htmlFor={`${id}-truck`} error={error}>
        <Select
          id={`${id}-truck`}
          name="vehicleId"
          value={selected}
          onChange={(event) => setChoice(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? fieldHelpId(`${id}-truck`) : undefined}
        >
          <option value="" disabled>
            {t.choose}
          </option>
          {options.map((truck) => (
            <option key={truck.id} value={truck.id}>
              {t.option(
                truck.name,
                truck.holder && truck.holder.id !== operator.id ? truck.holder.name : null,
              )}
            </option>
          ))}
          {trucks.length > 0 && <option value={NO_TRUCK}>{t.none}</option>}
        </Select>
      </Field>
      {chosen && holder && (
        <div className="space-y-3">
          <Notice tone="attention">{t.replaceWarning(chosen.name, holder.name)}</Notice>
          {/* Keyed: agreeing to take one truck says nothing of the next one. */}
          <label
            key={`${chosen.id}-${holder.id}`}
            className="flex items-center gap-2.5 text-subhead text-text"
          >
            <input
              type="checkbox"
              name="replacesId"
              value={holder.id}
              className="size-4 accent-accent"
            />
            {t.replaceConfirm(holder.name)}
          </label>
        </div>
      )}
      {released.length > 0 && (
        <p className="text-footnote text-text-dim">
          {t.releases(released.map((truck) => truck.name))}
        </p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="secondary">
            {uiCopy.cancel}
          </Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={pending}>
          {removing ? t.remove : t.save}
        </Button>
      </DialogFooter>
    </form>
  );
}
