'use client';

import {
  axleConfigurationLabel,
  BODY_LENGTHS_FT,
  BODY_TYPES,
  carrierWebCopy,
  configurationsFor,
  fleetCopy,
  OTHER_CONFIGURATION,
  OTHER_LENGTH,
  SPECIAL_REQUIREMENTS,
  specialRequirementLabels,
  truckChoice,
  truckChoiceLabels,
  truckChoicesFor,
  unitTypeLabels,
  type SpecialRequirement,
} from '@transport/shared';
import { useActionState, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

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
  // The axles on offer depend on the truck and on whether it pulls two trailers.
  const [truck, setTruck] = useState(values.truck || 'fifth_wheel');
  const [doubleTrailer, setDoubleTrailer] = useState(values.doubleTrailer ?? '');
  const [axles, setAxles] = useState(values.axleConfiguration ?? '');
  const [length, setLength] = useState(values.bodyLength ?? '');
  // Controlled: React resets uncontrolled inputs after every submit, so a
  // failed save would silently put back the saved features.
  const [checked, setChecked] = useState<readonly string[]>(features);
  const choice = truckChoice(truck);
  const tractor = choice?.kind === 'tractor';
  const fifthWheel = choice?.truckType === 'fifth_wheel';
  // Editing: the kind of the unit is fixed, its type of truck is not.
  const choices = truckChoicesFor(vehicleId ? (truckChoice(initial.truck)?.kind ?? null) : null);
  const configurations = choice ? configurationsFor(choice.truckType, doubleTrailer === 'yes') : [];
  const errors = state.fieldErrors ?? {};

  return (
    <form action={action} className="space-y-5" noValidate>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.message && <Notice tone="success">{state.message}</Notice>}
      {vehicleId && <input type="hidden" name="vehicleId" value={vehicleId} />}
      {returnTo && <input type="hidden" name="returnTo" value={returnTo} />}
      <div className="grid gap-4 sm:grid-cols-2">
        {choices.length === 1 && choices[0] ? (
          <div className="space-y-1.5">
            <p className="text-label text-text-dim">{c.truckLabel}</p>
            <input type="hidden" name="truck" value={choices[0]} />
            <p className="flex h-control items-center rounded-sm bg-surface-high px-3 text-callout text-text">
              {truckChoiceLabels[choices[0]]}
            </p>
            <p className="text-footnote text-text-dim">{w.units.kindLocked}</p>
          </div>
        ) : (
          <Choice
            id={`${id}-truck`}
            submission={state}
            name="truck"
            label={c.truckLabel}
            error={errors.kind ?? errors.truckType}
            value={truck}
            onChange={(value) => {
              setTruck(value);
              setAxles('');
            }}
          >
            {choices.map((value) => (
              <option key={value} value={value}>
                {truckChoiceLabels[value]}
              </option>
            ))}
          </Choice>
        )}
        {/* D19-E1: a company without business units of its own is not asked for one. */}
        {!vehicleId && businessUnits.length === 0 && defaultBusinessUnitId && (
          <input type="hidden" name="businessUnitId" value={defaultBusinessUnitId} />
        )}
        {!vehicleId && businessUnits.length > 0 && (
          <Choice
            id={`${id}-business-unit`}
            name="businessUnitId"
            label={w.businessUnitField}
            hint={w.businessUnitHint}
            error={errors.businessUnitId}
            defaultValue={values.businessUnitId ?? defaultBusinessUnitId ?? ''}
            submission={state}
          >
            <option value="" disabled />
            {businessUnits.map((unit) => (
              <option key={unit.id} value={unit.id}>
                {unit.name}
              </option>
            ))}
          </Choice>
        )}
        <Field name="plate" label={c.plateLabel} state={fieldState} autoCapitalize="characters" />
        <Field name="fleetNumber" label={c.fleetNumberLabel} state={fieldState} />
        <Field name="modelYear" label={c.modelYearLabel} state={fieldState} inputMode="numeric" />
        {fifthWheel && (
          <Choice
            id={`${id}-double`}
            submission={state}
            name="doubleTrailer"
            label={c.doubleTrailerLabel}
            hint={tractor ? c.tractorHint : undefined}
            error={errors.doubleTrailer}
            value={doubleTrailer}
            onChange={(value) => {
              setDoubleTrailer(value);
              setAxles('');
            }}
          >
            <option value="" disabled />
            <option value="no">{c.single}</option>
            <option value="yes">{c.double}</option>
          </Choice>
        )}
        <Choice
          id={`${id}-axles`}
          submission={state}
          name="axleConfiguration"
          label={c.axlesLabel}
          hint={c.axlesHint}
          error={errors.axleConfiguration}
          value={axles}
          onChange={setAxles}
        >
          <option value="" disabled />
          {configurations.map((configuration) => (
            <option key={configuration.code} value={configuration.code}>
              {axleConfigurationLabel(configuration)}
            </option>
          ))}
          <option value={OTHER_CONFIGURATION}>{c.axlesOther}</option>
        </Choice>
        {axles === OTHER_CONFIGURATION && (
          <Field
            name="axleCount"
            label={c.axlesOtherLabel}
            state={fieldState}
            inputMode="numeric"
          />
        )}
        {!tractor && (
          <>
            <Choice
              id={`${id}-body`}
              submission={state}
              name="bodyType"
              label={c.unitTypeLabel}
              error={errors.bodyType}
              defaultValue={values.bodyType ?? ''}
            >
              <option value="" disabled />
              {BODY_TYPES.map((type) => (
                <option key={type} value={type}>
                  {unitTypeLabels[type]}
                </option>
              ))}
            </Choice>
            <Choice
              id={`${id}-length`}
              submission={state}
              name="bodyLength"
              label={c.lengthLabel}
              hint={doubleTrailer === 'yes' ? c.lengthHint : undefined}
              error={length === OTHER_LENGTH ? undefined : errors.bodyLengthFt}
              value={length}
              onChange={setLength}
            >
              <option value="" disabled />
              {BODY_LENGTHS_FT.map((feet) => (
                <option key={feet} value={String(feet)}>
                  {c.lengthOption(feet)}
                </option>
              ))}
              <option value={OTHER_LENGTH}>{c.lengthOther}</option>
            </Choice>
            {length === OTHER_LENGTH && (
              <Field
                name="bodyLengthOther"
                label={c.lengthOtherLabel}
                state={{
                  ...fieldState,
                  fieldErrors: { bodyLengthOther: errors.bodyLengthFt ?? '' },
                }}
                inputMode="numeric"
              />
            )}
            <Field
              name="capacityTons"
              label={c.capacityTonsLabel}
              hint={c.capacityHint}
              state={{ ...fieldState, fieldErrors: { capacityTons: errors.capacityKg ?? '' } }}
              inputMode="decimal"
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
        {(['hasCamera', 'hasGps'] as const).map((name) => (
          <Choice
            key={name}
            id={`${id}-${name}`}
            submission={state}
            name={name}
            label={name === 'hasCamera' ? c.cameraLabel : c.gpsLabel}
            error={errors[name]}
            defaultValue={values[name] ?? ''}
          >
            <option value="" disabled />
            <option value="yes">{c.yes}</option>
            <option value="no">{c.no}</option>
          </Choice>
        ))}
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

/**
 * A labelled select with its hint and error. React resets a form after every
 * submit, and a reset <select> shows its first option even when it is
 * controlled: the choice is put back after each submission.
 */
function Choice({
  id,
  name,
  label,
  hint,
  error,
  value,
  defaultValue = '',
  submission,
  onChange,
  children,
}: {
  id: string;
  name: string;
  label: string;
  hint?: string;
  error?: string;
  /** Given when the form follows the choice; else the select keeps it from `defaultValue`. */
  value?: string;
  defaultValue?: string;
  /** What the last submit answered. */
  submission: FormState;
  onChange?: (value: string) => void;
  children: ReactNode;
}) {
  const select = useRef<HTMLSelectElement>(null);
  const [own, setOwn] = useState(defaultValue);
  const current = value ?? own;
  useLayoutEffect(() => {
    if (select.current) select.current.value = current;
  }, [submission, current]);
  return (
    <FormField label={label} htmlFor={id} error={error} hint={hint}>
      <Select
        ref={select}
        id={id}
        name={name}
        value={current}
        onChange={(event) => {
          setOwn(event.target.value);
          onChange?.(event.target.value);
        }}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? fieldHelpId(id) : undefined}
      >
        {children}
      </Select>
    </FormField>
  );
}
