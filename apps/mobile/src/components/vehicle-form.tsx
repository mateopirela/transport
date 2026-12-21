import {
  axleConfigurationLabel,
  BODY_LENGTHS_FT,
  BODY_TYPES,
  configurationsFor,
  fleetCopy,
  fleetErrorCopy,
  OTHER_CONFIGURATION,
  OTHER_LENGTH,
  SPECIAL_REQUIREMENTS,
  specialRequirementLabels,
  toOptions,
  truckChoice,
  truckChoiceLabels,
  truckChoicesFor,
  unitTypeLabels,
  vehicleFormSchema,
  type BusinessUnitRef,
} from '@transport/shared';
import { useState, type ReactNode } from 'react';

import { toggleItem, vehicleSchemaInput, type VehicleFormState } from '../lib/fleet-forms';
import { saveVehicle } from '../lib/fleet-api';
import { fleetErrorMessage } from '../lib/fleet-errors';
import { validateForm, type FieldErrors } from '../lib/forms';
import type { Supabase } from '../lib/supabase';
import { BusinessUnitChoice } from './business-unit-fields';
import { ChoiceCell, MultiChoiceCell } from './choice-cell';
import { Cell, FieldCell, Footnote, Group, GroupLabel, Notice } from './ui';

const copy = fleetCopy.units;
const BODY_OPTIONS = toOptions(BODY_TYPES, unitTypeLabels);
const LENGTH_OPTIONS = [
  ...BODY_LENGTHS_FT.map((feet) => ({ value: String(feet), label: copy.lengthOption(feet) })),
  { value: OTHER_LENGTH, label: copy.lengthOther },
];
const YES_NO_OPTIONS = [
  { value: 'yes', label: copy.yes },
  { value: 'no', label: copy.no },
];
const TRAILER_OPTIONS = [
  { value: 'no', label: copy.single },
  { value: 'yes', label: copy.double },
];
const FEATURE_OPTIONS = toOptions(SPECIAL_REQUIREMENTS, specialRequirementLabels);

/** The real dimensions (X6): the form's text, its error in the schema and its label. */
const MEASURES = [
  { field: 'heightM', error: 'heightCm', label: copy.measures.height, keyboard: 'decimal-pad' },
  { field: 'widthM', error: 'widthCm', label: copy.measures.width, keyboard: 'decimal-pad' },
  { field: 'lengthM', error: 'lengthCm', label: copy.measures.length, keyboard: 'decimal-pad' },
  { field: 'tareKg', error: 'tareKg', label: copy.measures.tare, keyboard: 'number-pad' },
  {
    field: 'maxGrossKg',
    error: 'maxGrossKg',
    label: copy.measures.maxGross,
    keyboard: 'number-pad',
  },
] as const;

/** The save of a form: its label, what it does and whether it is running. */
export interface FormSave {
  label: string;
  onPress: () => void;
  loading: boolean;
  disabled?: boolean;
}

/**
 * Registers a unit or edits it (`vehicleId`): the fields in a group and the
 * save, which the screen shows as its primary action or as a secondary
 * button. The kind cannot change after registration. A new unit goes to the
 * business unit chosen among `businessUnits` (G4). Calls `onSaved` with the
 * unit id.
 */
export function useVehicleForm({
  client,
  companyId,
  vehicleId,
  initial,
  businessUnits = [],
  onSaved,
}: {
  client: Supabase;
  companyId: string;
  vehicleId: string | null;
  initial: VehicleFormState;
  businessUnits?: readonly BusinessUnitRef[];
  onSaved: (id: string) => void;
}): { section: ReactNode; save: FormSave } {
  const [form, setForm] = useState(initial);
  const [businessUnitId, setBusinessUnitId] = useState<string | undefined>();
  const [errors, setErrors] = useState<FieldErrors>({});
  const [message, setMessage] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const choice = truckChoice(form.truck);
  const tractor = choice?.kind === 'tractor';
  const fifthWheel = choice?.truckType === 'fifth_wheel';
  // Editing: the kind of the unit is fixed, its type of truck is not.
  const truckOptions = toOptions(
    truckChoicesFor(vehicleId ? (truckChoice(initial.truck)?.kind ?? null) : null),
    truckChoiceLabels,
  );
  const axleOptions = [
    ...(choice ? configurationsFor(choice.truckType, form.doubleTrailer === 'yes') : []).map(
      (c) => ({ value: c.code, label: axleConfigurationLabel(c) }),
    ),
    { value: OTHER_CONFIGURATION, label: copy.axlesOther },
  ];

  const set = <K extends keyof VehicleFormState>(field: K, value: VehicleFormState[K]) =>
    setForm((current) => ({ ...current, [field]: value }));

  async function save() {
    setMessage(null);
    const parsed = validateForm(vehicleFormSchema, vehicleSchemaInput(form));
    const unitMissing = !vehicleId && businessUnits.length > 1 && !businessUnitId;
    setErrors({
      ...(parsed.ok ? {} : parsed.errors),
      ...(unitMissing ? { businessUnitId: fleetErrorCopy.businessUnitRequired } : {}),
    });
    if (!parsed.ok || unitMissing) return;
    setSaving(true);
    try {
      const id = await saveVehicle(
        client,
        parsed.data,
        vehicleId ? { id: vehicleId } : { companyId, businessUnitId },
      );
      setMessage({ tone: 'info', text: copy.saved });
      onSaved(id);
    } catch (error) {
      setMessage({ tone: 'danger', text: fleetErrorMessage(error) });
    } finally {
      setSaving(false);
    }
  }

  const section = (
    <>
      <Group>
        {truckOptions.length === 1 && truckOptions[0] ? (
          <Cell icon="units" title={truckOptions[0].label} />
        ) : (
          <ChoiceCell
            label={copy.truckLabel}
            options={truckOptions}
            value={choice?.value}
            onChange={(truck) => {
              // The axles on offer depend on the truck.
              if (truck) setForm((now) => ({ ...now, truck, axleConfiguration: '' }));
            }}
            error={errors.kind ?? errors.truckType}
          />
        )}
        {vehicleId ? null : (
          <BusinessUnitChoice
            units={businessUnits}
            value={businessUnitId}
            onChange={setBusinessUnitId}
            error={errors.businessUnitId}
          />
        )}
        <FieldCell
          label={copy.plateLabel}
          value={form.plate}
          onChangeText={(text) => set('plate', text)}
          error={errors.plate}
          autoCapitalize="characters"
          autoCorrect={false}
        />
        <FieldCell
          label={copy.fleetNumberLabel}
          value={form.fleetNumber}
          onChangeText={(text) => set('fleetNumber', text)}
          error={errors.fleetNumber}
        />
        <FieldCell
          label={copy.modelYearLabel}
          value={form.modelYear}
          onChangeText={(text) => set('modelYear', text)}
          error={errors.modelYear}
          keyboardType="number-pad"
        />
        {fifthWheel ? (
          <ChoiceCell
            label={copy.doubleTrailerLabel}
            options={TRAILER_OPTIONS}
            value={form.doubleTrailer || undefined}
            onChange={(doubleTrailer) => {
              if (doubleTrailer)
                setForm((now) => ({ ...now, doubleTrailer, axleConfiguration: '' }));
            }}
            error={errors.doubleTrailer}
          />
        ) : null}
        <ChoiceCell
          label={copy.axlesLabel}
          options={axleOptions}
          value={form.axleConfiguration || undefined}
          onChange={(code) => {
            if (code) set('axleConfiguration', code);
          }}
          error={errors.axleConfiguration}
        />
        {form.axleConfiguration === OTHER_CONFIGURATION ? (
          <FieldCell
            label={copy.axlesOtherLabel}
            value={form.axleCount}
            onChangeText={(text) => set('axleCount', text)}
            error={errors.axleCount}
            keyboardType="number-pad"
          />
        ) : null}
        {tractor ? null : (
          <>
            <ChoiceCell
              label={copy.unitTypeLabel}
              options={BODY_OPTIONS}
              value={BODY_TYPES.find((type) => type === form.bodyType)}
              onChange={(bodyType) => {
                if (bodyType) set('bodyType', bodyType);
              }}
              error={errors.bodyType}
            />
            <ChoiceCell
              label={copy.lengthLabel}
              options={LENGTH_OPTIONS}
              value={form.bodyLength || undefined}
              onChange={(length) => {
                if (length) set('bodyLength', length);
              }}
              error={form.bodyLength === OTHER_LENGTH ? undefined : errors.bodyLengthFt}
            />
            {form.bodyLength === OTHER_LENGTH ? (
              <FieldCell
                label={copy.lengthOtherLabel}
                value={form.bodyLengthOther}
                onChangeText={(text) => set('bodyLengthOther', text)}
                error={errors.bodyLengthFt}
                keyboardType="number-pad"
              />
            ) : null}
            <FieldCell
              label={copy.capacityTonsLabel}
              value={form.capacityTons}
              onChangeText={(text) => set('capacityTons', text)}
              error={errors.capacityKg}
              keyboardType="decimal-pad"
            />
            <FieldCell
              label={copy.capacityM3Label}
              value={form.capacityM3}
              onChangeText={(text) => set('capacityM3', text)}
              error={errors.capacityM3}
              keyboardType="decimal-pad"
            />
          </>
        )}
        <ChoiceCell
          label={copy.cameraLabel}
          options={YES_NO_OPTIONS}
          value={form.hasCamera || undefined}
          onChange={(value) => {
            if (value) set('hasCamera', value);
          }}
          error={errors.hasCamera}
        />
        <ChoiceCell
          label={copy.gpsLabel}
          options={YES_NO_OPTIONS}
          value={form.hasGps || undefined}
          onChange={(value) => {
            if (value) set('hasGps', value);
          }}
          error={errors.hasGps}
        />
        <MultiChoiceCell
          label={copy.featuresLabel}
          options={FEATURE_OPTIONS}
          values={form.features}
          onToggle={(feature) => set('features', toggleItem(form.features, feature))}
          error={errors.features}
        />
      </Group>
      {tractor ? <Footnote>{copy.tractorHint}</Footnote> : null}
      <Footnote>{copy.axlesHint}</Footnote>
      <GroupLabel>{copy.measures.title}</GroupLabel>
      <Group>
        {MEASURES.map(({ field, error, label, keyboard }) => (
          <FieldCell
            key={field}
            label={label}
            value={form[field]}
            onChangeText={(text) => set(field, text)}
            error={errors[error]}
            keyboardType={keyboard}
          />
        ))}
      </Group>
      <Footnote>{copy.measures.hint}</Footnote>
      {message ? (
        <Notice tone={message.tone === 'info' ? 'done' : 'danger'}>{message.text}</Notice>
      ) : null}
    </>
  );
  return { section, save: { label: copy.save, onPress: () => void save(), loading: saving } };
}
