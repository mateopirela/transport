'use client';

import {
  ANY_AXLES,
  axleConfigurationLabel,
  BODY_LENGTHS_FT,
  kgToTons,
  typicalCargoKg,
  BODY_TYPES,
  brokeredCopy,
  CARGO_TYPES,
  clientListsCopy,
  cargoTypeLabels,
  fleetCopy,
  formatDuration,
  HANDLING_MINUTES,
  LOAD_TRUCK_VALUES,
  loadCorrectionsCopy,
  loadsCopy,
  loadTruckLabels,
  OTHER_LENGTH,
  SPECIAL_REQUIREMENTS,
  specialRequirementLabels,
  toOptions,
  unitTypeLabels,
  type SelectOption,
} from '@transport/shared';
import { useActionState, useId, useRef, useState } from 'react';

import { Field, Notice } from '@/components/auth-forms';
import { Choice } from '@/components/choice';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ErrorText, Field as FieldFrame, fieldHelpId } from '@/components/ui/field';
import { Select as SelectControl } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { formEntries, type FormState } from '@/lib/forms';
import { saveLoad, type LoadFormState } from '@/lib/loads/actions';
import {
  DRAFT_INTENT,
  newLoadIntent,
  parseBrokeredLoadForm,
  axlesOfTruck,
  parseLoadForm,
  placeFromValues,
  SEND_INTENT,
  type PlaceValue,
} from '@/lib/loads/form';

import { PlaceField } from './place-field';
import { RouteMap, type RoutePoint } from './route-map';

const c = loadsCopy.form;
const b = brokeredCopy.shipper;
const corrections = loadCorrectionsCopy.client;

const cargoOptions = toOptions(CARGO_TYPES, cargoTypeLabels);
const bodyOptions = toOptions(BODY_TYPES, unitTypeLabels);
const minuteOptions = HANDLING_MINUTES.map((minutes) => ({
  value: String(minutes),
  label: formatDuration(minutes),
}));
const requirementOptions = toOptions(SPECIAL_REQUIREMENTS, specialRequirementLabels);

const toPoint = (place: PlaceValue | null): RoutePoint | null =>
  place && { lat: Number(place.lat), lng: Number(place.lng), label: place.city };

/**
 * Create or edit a load. Validates in the browser with the same schema as the
 * server action (loadFormSchema), so most mistakes never leave the page.
 * A new load is sent to Logística or kept as a draft (N-D4): its price is the
 * client's target.
 */
export function LoadForm({
  loadId,
  initialValues = {},
  roadFactor,
  published = false,
  revision: readRevision,
  hidePrice = false,
}: {
  /** Present when editing an existing load. */
  loadId?: string;
  initialValues?: Record<string, string>;
  roadFactor: number;
  /** An edited load published directly before N4: its price is the carriers' to accept. */
  published?: boolean;
  /** A load Logística already has (N10): the version these values are of. */
  revision?: number;
  /** Without the target price: the client accepted a price, or does not read them. */
  hidePrice?: boolean;
}) {
  const [state, action, pending] = useActionState<LoadFormState, FormData>(saveLoad, {
    values: initialValues,
  });
  // The version of what the form was filled with, even if the page is read again under it.
  const [revision] = useState(readRevision);
  // The answer whose question the client already closed.
  const [answered, setAnswered] = useState<LoadFormState | null>(null);
  const acceptRef = useRef<HTMLButtonElement>(null);
  const [clientErrors, setClientErrors] = useState<Record<string, string> | null>(null);
  const [origin, setOrigin] = useState(() => placeFromValues(initialValues, 'origin'));
  const [destination, setDestination] = useState(() =>
    placeFromValues(initialValues, 'destination'),
  );
  const view: FormState = { values: state.values, fieldErrors: clientErrors ?? state.fieldErrors };
  const errors = view.fieldErrors ?? {};
  const error = clientErrors ? c.fixErrors : state.error;

  function validate(event: React.FormEvent<HTMLFormElement>) {
    const formData = new FormData(event.currentTarget);
    // The button that submits (Enter counts as the first one).
    const { submitter } = event.nativeEvent as SubmitEvent;
    const intent = submitter instanceof HTMLButtonElement ? submitter.value : null;
    const requirements = formData.getAll('specialRequirements').map(String);
    const entries = formEntries(formData);
    const asked = loadId ? null : newLoadIntent(intent);
    const result =
      asked === 'send'
        ? parseBrokeredLoadForm(entries, requirements)
        : parseLoadForm(entries, requirements);
    if (result.success) {
      setClientErrors(null);
      return;
    }
    event.preventDefault();
    setClientErrors(result.state.fieldErrors ?? {});
  }

  function acceptNewQuote() {
    setAnswered(state);
    const button = acceptRef.current;
    button?.form?.requestSubmit(button);
  }

  const steps = (Object.keys(SECTION_IDS) as SectionKey[]).map((key) => ({
    key,
    title: c.sections[key],
  }));

  return (
    <form action={action} onSubmit={validate} noValidate>
      {loadId && <input type="hidden" name="loadId" value={loadId} />}
      {revision !== undefined && <input type="hidden" name="revision" value={revision} />}
      <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_18rem] xl:items-start">
        <div className="min-w-0 space-y-8">
          {error && <Notice tone="error">{error}</Notice>}

          <Section step={1} id={SECTION_IDS.route} title={c.sections.route}>
            <div className="grid gap-4 2xl:grid-cols-2">
              <div className="space-y-4">
                <PlaceField
                  name="origin"
                  label={c.origin}
                  value={origin}
                  onChange={setOrigin}
                  error={errors.origin}
                />
                <PlaceField
                  name="destination"
                  label={c.destination}
                  value={destination}
                  onChange={setDestination}
                  error={errors.destination}
                />
              </div>
              <RouteMap
                origin={toPoint(origin)}
                destination={toPoint(destination)}
                roadFactor={roadFactor}
              />
            </div>
          </Section>

          <Section
            step={2}
            id={SECTION_IDS.schedule}
            title={c.sections.schedule}
            hint={c.timeZoneHint}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              {(['pickupStart', 'pickupEnd', 'deliveryStart', 'deliveryEnd'] as const).map(
                (name) => (
                  <Field
                    key={name}
                    name={name}
                    label={c[name]}
                    type="datetime-local"
                    state={view}
                  />
                ),
              )}
              <Handling name="loadingMinutes" values={initialValues} state={view} />
              <Handling name="unloadingMinutes" values={initialValues} state={view} />
            </div>
          </Section>

          <Section step={3} id={SECTION_IDS.cargo} title={c.sections.cargo}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Select name="cargoType" label={c.cargoType} options={cargoOptions} state={view} />
              <Field name="description" label={c.description} maxLength={500} state={view} />
              <Field name="weightKg" label={c.weightKg} inputMode="decimal" state={view} />
              <Field name="volumeM3" label={c.volumeM3} inputMode="decimal" state={view} />
              <Field
                name="declaredValue"
                label={c.declaredValue}
                hint={c.declaredValueHint}
                inputMode="decimal"
                state={view}
              />
            </div>
            <Paragraph
              name="insuranceRequirements"
              label={c.insuranceRequirements}
              hint={c.insuranceRequirementsHint}
              state={view}
            />
          </Section>

          <Section step={4} id={SECTION_IDS.unit} title={c.sections.unit}>
            <Unit values={initialValues} submission={state} state={view} />
            <Requirements state={view} />
            <Paragraph
              name="requirementsText"
              label={c.requirementsText}
              hint={c.requirementsTextHint}
              state={view}
            />
          </Section>

          <Section step={5} id={SECTION_IDS.price} title={c.sections.price}>
            <div className="grid gap-4 sm:grid-cols-2">
              {!hidePrice && (
                <Field
                  name="price"
                  label={!loadId ? b.targetPrice : published ? c.price : b.draftTargetPrice}
                  hint={
                    !loadId ? b.targetPriceHint : published ? c.priceHint : b.draftTargetPriceHint
                  }
                  inputMode="decimal"
                  state={view}
                />
              )}
              <Field
                name="tolls"
                label={c.tolls}
                hint={c.tollsHint}
                inputMode="decimal"
                state={view}
              />
            </div>
            <Paragraph
              name="managerNotes"
              label={c.managerNotes}
              hint={c.managerNotesHint}
              state={view}
            />
            {!loadId && <UrgentOption state={view} />}
          </Section>
        </div>

        {/* The steps and the one primary of the screen (§0.4): beside the form
            and in view while it scrolls on the desktop, a bar fixed to the
            bottom on a phone. The primary stays the first submit button of
            the form, so Enter still sends the load. */}
        <aside
          data-bottom-actions
          className="sticky bottom-0 z-10 -mx-4 border-t bg-bg px-4 py-3 sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10 xl:top-6 xl:bottom-auto xl:mx-0 xl:border xl:bg-cell xl:p-0"
        >
          <nav aria-label={clientListsCopy.loadForm.steps} className="hidden xl:block">
            <p className="px-5 pt-5 pb-2 text-label text-text-dim">
              {clientListsCopy.loadForm.steps}
            </p>
            <ol className="px-3 pb-3">
              {steps.map((step, index) => (
                <li key={step.key}>
                  <a
                    href={`#${SECTION_IDS[step.key]}`}
                    className="flex h-9 items-center gap-3 rounded-sm px-2 text-subhead text-text transition-colors hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-text"
                  >
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full border border-control text-caption font-semibold text-text-dim tabular-nums">
                      {index + 1}
                    </span>
                    {step.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
          <div className="xl:border-t xl:p-5">
            {loadId ? (
              <Button type="submit" className="w-full" disabled={pending} loading={pending}>
                {pending ? c.pending : c.saveChanges}
              </Button>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-1">
                <Button
                  type="submit"
                  name="intent"
                  value={SEND_INTENT}
                  disabled={pending}
                  loading={pending}
                >
                  {pending ? b.submitting : b.submit}
                </Button>
                <Button
                  type="submit"
                  name="intent"
                  value={DRAFT_INTENT}
                  variant="secondary"
                  disabled={pending}
                >
                  {c.saveDraft}
                </Button>
              </div>
            )}
          </div>
        </aside>
      </div>
      {revision !== undefined && (
        <>
          {/* What the dialog submits: the same form, accepting a new price. */}
          <button ref={acceptRef} type="submit" name="acceptNewQuote" value="1" hidden />
          <ConfirmDialog
            open={state.newQuote === true && answered !== state}
            onOpenChange={(open) => {
              if (!open) setAnswered(state);
            }}
            title={corrections.confirmTitle}
            description={corrections.confirmBody}
            confirmLabel={corrections.confirm}
            onConfirm={acceptNewQuote}
          />
        </>
      )}
    </form>
  );
}

/** The anchors of the form's steps. */
const SECTION_IDS = {
  route: 'paso-ruta',
  schedule: 'paso-fechas',
  cargo: 'paso-mercancia',
  unit: 'paso-unidad',
  price: 'paso-precio',
} as const;
type SectionKey = keyof typeof SECTION_IDS;

/** One step of the form: its number, its title and its fields on a cell. */
function Section({
  step,
  id,
  title,
  hint,
  children,
}: {
  step: number;
  id: string;
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-6">
      <div className="mb-3 flex items-center gap-3">
        <span
          aria-hidden
          className="flex size-6 shrink-0 items-center justify-center rounded-full bg-text text-caption font-semibold text-bg tabular-nums"
        >
          {step}
        </span>
        <h2 id={`${id}-title`} className="text-headline font-extrabold text-text">
          {title}
        </h2>
      </div>
      <div className="space-y-4 border bg-cell p-4 sm:p-5">{children}</div>
      {hint && <p className="mt-2 text-footnote text-text-dim">{hint}</p>}
    </section>
  );
}

function Select({
  name,
  label,
  options,
  empty = c.select,
  state,
}: {
  name: string;
  label: string;
  options: SelectOption<string>[];
  empty?: string;
  state: FormState;
}) {
  const error = state.fieldErrors?.[name];
  const id = `field-${name}`;
  return (
    <FieldFrame label={label} htmlFor={id} error={error}>
      <SelectControl
        id={id}
        name={name}
        defaultValue={state.values?.[name] ?? ''}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? fieldHelpId(id) : undefined}
      >
        <option value="">{empty}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </SelectControl>
    </FieldFrame>
  );
}

/**
 * The unit the client asks for (N2). The axles on offer follow the truck, so
 * no combination outside the catalog can be chosen; another truck clears them.
 */
function Unit({
  values,
  submission,
  state,
}: {
  values: Record<string, string>;
  submission: FormState;
  state: FormState;
}) {
  const id = useId();
  const [truck, setTruck] = useState(values.truck ?? '');
  const [body, setBody] = useState(values.bodyType ?? '');
  const [length, setLength] = useState(values.bodyLength ?? '');
  const [axles, setAxles] = useState(values.axleConfiguration ?? '');
  const typicalCargo = typicalCargoKg(truck, body, axles);
  const errors = state.fieldErrors ?? {};
  const other = length === OTHER_LENGTH;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Choice
        id={`${id}-truck`}
        name="truck"
        label={c.truck}
        error={errors.truck}
        value={truck}
        onChange={(value) => {
          setTruck(value);
          setAxles('');
        }}
        submission={submission}
      >
        <option value="">{c.select}</option>
        {LOAD_TRUCK_VALUES.map((value) => (
          <option key={value} value={value}>
            {loadTruckLabels[value]}
          </option>
        ))}
      </Choice>
      <Choice
        id={`${id}-body`}
        name="bodyType"
        label={c.bodyType}
        error={errors.bodyType}
        value={body}
        onChange={setBody}
        submission={submission}
      >
        <option value="">{c.select}</option>
        {bodyOptions.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Choice>
      <Choice
        id={`${id}-length`}
        name="bodyLength"
        label={c.length}
        hint={truck === 'full' ? fleetCopy.units.lengthHint : undefined}
        error={other ? undefined : errors.bodyLength}
        value={length}
        onChange={setLength}
        submission={submission}
      >
        <option value="">{c.select}</option>
        {BODY_LENGTHS_FT.map((feet) => (
          <option key={feet} value={String(feet)}>
            {fleetCopy.units.lengthOption(feet)}
          </option>
        ))}
        <option value={OTHER_LENGTH}>{fleetCopy.units.lengthOther}</option>
      </Choice>
      {other && (
        <Field
          name="bodyLengthOther"
          label={fleetCopy.units.lengthOtherLabel}
          inputMode="numeric"
          state={{ ...state, fieldErrors: { bodyLengthOther: errors.bodyLength ?? '' } }}
        />
      )}
      <Choice
        id={`${id}-axles`}
        name="axleConfiguration"
        label={c.axles}
        hint={
          !truck
            ? c.axlesPickTruck
            : typicalCargo === null
              ? c.axlesHint
              : c.axlesTypical(kgToTons(typicalCargo))
        }
        error={errors.axleConfiguration}
        value={axles}
        onChange={setAxles}
        submission={submission}
      >
        <option value="">{c.select}</option>
        {axlesOfTruck(truck).map((configuration) => (
          <option key={configuration.code} value={configuration.code}>
            {axleConfigurationLabel(configuration)}
          </option>
        ))}
        {truck && <option value={ANY_AXLES}>{c.axlesAny}</option>}
      </Choice>
    </div>
  );
}

/** How long loading or unloading takes, more or less; "No lo sé" sends nothing. */
function Handling({
  name,
  values,
  state,
}: {
  name: 'loadingMinutes' | 'unloadingMinutes';
  values: Record<string, string>;
  state: FormState;
}) {
  const current = values[name];
  // A time an API client saved that the form does not offer stays selectable.
  const options =
    !current || minuteOptions.some((option) => option.value === current)
      ? minuteOptions
      : [...minuteOptions, { value: current, label: formatDuration(Number(current)) }];
  return (
    <Select name={name} label={c[name]} options={options} empty={c.handlingUnknown} state={state} />
  );
}

/** A free text of the load, up to 1,000 characters. */
function Paragraph({
  name,
  label,
  hint,
  state,
}: {
  name: string;
  label: string;
  hint: string;
  state: FormState;
}) {
  const id = `field-${name}`;
  const error = state.fieldErrors?.[name];
  return (
    <FieldFrame label={label} htmlFor={id} hint={hint} error={error}>
      <Textarea
        id={id}
        name={name}
        rows={3}
        maxLength={1000}
        defaultValue={state.values?.[name]}
        aria-invalid={error ? true : undefined}
        aria-describedby={fieldHelpId(id)}
      />
    </FieldFrame>
  );
}

/** Asks for the quote of a new load as urgent (Q5); it counts only when the load is sent. */
function UrgentOption({ state }: { state: FormState }) {
  return (
    <div>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-callout text-text">
        <input
          type="checkbox"
          name="urgent"
          value="1"
          defaultChecked={state.values?.urgent === '1'}
          aria-describedby="urgent-hint"
          className="size-4 shrink-0 accent-accent"
        />
        {b.urgent.option}
      </label>
      <p id="urgent-hint" className="text-footnote text-text-dim">
        {b.urgent.optionHint}
      </p>
    </div>
  );
}

function Requirements({ state }: { state: FormState }) {
  const selected = new Set(state.values?.specialRequirements?.split(',') ?? []);
  const error = state.fieldErrors?.specialRequirements;
  return (
    <fieldset className="space-y-1.5">
      <legend className="mb-1.5 text-label text-text-dim">{c.specialRequirements}</legend>
      <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
        {requirementOptions.map((option) => (
          <label
            key={option.value}
            className="flex min-h-11 cursor-pointer items-center gap-3 text-callout text-text"
          >
            <input
              type="checkbox"
              name="specialRequirements"
              value={option.value}
              defaultChecked={selected.has(option.value)}
              className="size-4 shrink-0 accent-accent"
            />
            {option.label}
          </label>
        ))}
      </div>
      {error && <ErrorText>{error}</ErrorText>}
    </fieldset>
  );
}
