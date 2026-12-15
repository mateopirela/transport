'use client';

import {
  carrierWebCopy,
  defaultAxleCount,
  fleetCopy,
  roadsCopy,
  SPECIAL_REQUIREMENTS,
  specialRequirementLabels,
  UNIT_TYPES,
  unitTypeLabels,
  VEHICLE_KINDS,
  vehicleKindLabels,
  type SpecialRequirement,
} from '@transport/shared';
import { useActionState, useId, useState } from 'react';

import { Field } from '@/components/auth-forms';
import { CheckboxList } from '@/components/carrier/checkbox-list';
import { Button } from '@/components/ui/button';
import { ErrorText, Field as FormField, fieldHelpId } from '@/components/ui/field';
import { Notice } from '@/components/ui/notice';
import { Select } from '@/components/ui/select';
import { StickyFormActions } from '@/components/carrier/form-actions';
import type { BusinessUnitOption } from '@/lib/carrier/business-units';
import { saveCarrierVehicle } from '@/lib/carrier/fleet-actions';
import type { FormState } from '@/lib/forms';

const c = fleetCopy.units;
const w = carrierWebCopy.fleet;

/**
 * The real dimensions (X6): the field of the form, its error in the schema
 * and its label. Lengths are typed in meters and kept in centimeters.
 */
const MEASURES = [
  { name: 'heightM', error: 'heightCm', label: c.measures.height, inputMode: 'decimal' },
  { name: 'widthM', error: 'widthCm', label: c.measures.width, inputMode: 'decimal' },
  { name: 'lengthM', error: 'lengthCm', label: c.measures.length, inputMode: 'decimal' },
  { name: 'tareKg', error: 'tareKg', label: c.measures.tare, inputMode: 'numeric' },
  { name: 'maxGrossKg', error: 'maxGrossKg', label: c.measures.maxGross, inputMode: 'numeric' },
] as const;

/**
 * Registers a unit or edits it (G10b; B18 on the app): kind (fixed after
 * registration), plate, fleet number, model year and, for the unit that
 * carries the cargo, body type, capacity and features. A new unit needs its
 * business unit (the Gerente chooses; D19). The server action validates with
 * the shared vehicleFormSchema.
 */
export function VehicleForm({
  vehicleId,
  initial,
  features,
  businessUnits,
  defaultBusinessUnitId,
  primary = true,
  returnTo,
}: {
  /** Null to register a new unit. */
  vehicleId: string | null;
  /** Current values (text), to edit or refill. */
  initial: Record<string, string>;
  features: readonly SpecialRequirement[];
  /** Business units the new unit may join (empty when editing, or when there is nothing to choose). */
  businessUnits: readonly BusinessUnitOption[];
  defaultBusinessUnitId: string | null;
  /** Whether "Guardar" is the screen's primary (not while a release waits on the same screen). */
  primary?: boolean;
  /** Where a new unit goes after saving: its own page, or back to step 4 of the review (R3). */
  returnTo?: 'review';
}) {
  const id = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(saveCarrierVehicle, {
    values: initial,
  });
  const values = state.values ?? initial;
  // After a successful save the state carries only the message: the fields
  // keep showing the saved values (the page's, refreshed by revalidation).
  const fieldState: FormState = { ...state, values };
  const [kind, setKind] = useState(values.kind ?? 'trailer');
  // Controlled: React resets uncontrolled inputs after every submit, so a
  // failed save would silently put back the saved features.
  const [checked, setChecked] = useState<readonly string[]>(features);
  const tractor = kind === 'tractor';
  const errors = state.fieldErrors ?? {};

  return (
    <form action={action} className="space-y-5" noValidate>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.message && <Notice tone="success">{state.message}</Notice>}
      {vehicleId && <input type="hidden" name="vehicleId" value={vehicleId} />}
      {returnTo && <input type="hidden" name="returnTo" value={returnTo} />}
      <div className="grid gap-4 sm:grid-cols-2">
        {vehicleId ? (
          <div className="space-y-1.5">
            <p className="text-label text-text-dim">{c.kindLabel}</p>
            <input type="hidden" name="kind" value={kind} />
            <p className="flex h-control items-center rounded-sm bg-surface-high px-3 text-callout text-text">
              {vehicleKindLabels[kind as (typeof VEHICLE_KINDS)[number]]}
            </p>
            <p className="text-footnote text-text-dim">{w.units.kindLocked}</p>
          </div>
        ) : (
          <FormField label={c.kindLabel} htmlFor={`${id}-kind`} error={errors.kind}>
            <Select
              id={`${id}-kind`}
              name="kind"
              value={kind}
              onChange={(event) => setKind(event.target.value)}
            >
              {VEHICLE_KINDS.map((value) => (
                <option key={value} value={value}>
                  {vehicleKindLabels[value]}
                </option>
              ))}
            </Select>
          </FormField>
        )}
        {/* D19-E1: a company without business units of its own is not asked for one. */}
        {!vehicleId && businessUnits.length === 0 && defaultBusinessUnitId && (
          <input type="hidden" name="businessUnitId" value={defaultBusinessUnitId} />
        )}
        {!vehicleId && businessUnits.length > 0 && (
          <FormField
            label={w.businessUnitField}
            htmlFor={`${id}-business-unit`}
            error={errors.businessUnitId}
            hint={w.businessUnitHint}
          >
            <Select
              id={`${id}-business-unit`}
              name="businessUnitId"
              defaultValue={values.businessUnitId ?? defaultBusinessUnitId ?? ''}
              aria-invalid={errors.businessUnitId ? true : undefined}
              aria-describedby={fieldHelpId(`${id}-business-unit`)}
            >
              <option value="" disabled />
              {businessUnits.map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {unit.name}
                </option>
              ))}
            </Select>
          </FormField>
        )}
        <Field name="plate" label={c.plateLabel} state={fieldState} autoCapitalize="characters" />
        <Field name="fleetNumber" label={c.fleetNumberLabel} state={fieldState} />
        <Field name="modelYear" label={c.modelYearLabel} state={fieldState} inputMode="numeric" />
        <Field
          name="axleCount"
          label={roadsCopy.axles.label}
          state={fieldState}
          inputMode="numeric"
          hint={roadsCopy.axles.hint(
            defaultAxleCount(
              kind as (typeof VEHICLE_KINDS)[number],
              (values.unitType || null) as (typeof UNIT_TYPES)[number] | null,
            ),
          )}
        />
        {!tractor && (
          <>
            <FormField label={c.unitTypeLabel} htmlFor={`${id}-unit-type`} error={errors.unitType}>
              <Select
                id={`${id}-unit-type`}
                name="unitType"
                defaultValue={values.unitType ?? ''}
                aria-invalid={errors.unitType ? true : undefined}
                aria-describedby={errors.unitType ? fieldHelpId(`${id}-unit-type`) : undefined}
              >
                <option value="" disabled />
                {UNIT_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {unitTypeLabels[type]}
                  </option>
                ))}
              </Select>
            </FormField>
            <Field
              name="capacityKg"
              label={c.capacityKgLabel}
              state={fieldState}
              inputMode="numeric"
            />
            <Field
              name="capacityM3"
              label={c.capacityM3Label}
              state={fieldState}
              inputMode="decimal"
            />
            <div className="sm:col-span-2">
              <CheckboxList
                legend={c.featuresLabel}
                name="features"
                options={SPECIAL_REQUIREMENTS.map((feature) => ({
                  value: feature,
                  label: specialRequirementLabels[feature],
                }))}
                checked={checked}
                onChange={setChecked}
              />
              {errors.features && <ErrorText className="mt-1.5">{errors.features}</ErrorText>}
            </div>
          </>
        )}
      </div>
      <fieldset className="space-y-4" aria-describedby={`${id}-measures-hint`}>
        <legend className="text-label text-text-dim">{c.measures.title}</legend>
        <p id={`${id}-measures-hint`} className="text-footnote text-text-dim">
          {c.measures.hint}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          {MEASURES.map(({ name, error, label, inputMode }) => (
            <Field
              key={name}
              name={name}
              label={label}
              state={{ ...fieldState, fieldErrors: { [name]: errors[error] ?? '' } }}
              inputMode={inputMode}
            />
          ))}
        </div>
      </fieldset>
      <StickyFormActions>
        <Button type="submit" variant={primary ? 'primary' : 'secondary'} loading={pending}>
          {c.save}
        </Button>
      </StickyFormActions>
    </form>
  );
}
