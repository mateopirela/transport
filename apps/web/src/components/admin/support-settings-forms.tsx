'use client';

import {
  adminSettingsCopy,
  APP_PLATFORMS,
  APP_UPDATE_URL_MAX_LENGTH,
  appVersionSettingsCopy,
  formatPhone,
  FULMIS_LEGAL_NAME_MAX_LENGTH,
  freightInvoicesCopy,
  routeDeviationCopy,
  SUPPORT_HOURS_MAX_LENGTH,
  type AppPlatform,
  type AppRequirements,
  type FulmisFiscalData,
  type RoutePathSource,
} from '@transport/shared';
import { Fragment, useActionState, useId } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import {
  setAppMinVersionAction,
  setAppUpdateUrlAction,
  setFulmisLegalNameAction,
  setFulmisRfcAction,
  setFulmisTaxRegimeAction,
  setFulmisZipAction,
  setApproximateDeviationKmAction,
  setRoadDeviationKmAction,
  setSupportHoursAction,
  setSupportWhatsappAction,
} from '@/lib/admin/settings-actions';
import type { FormState } from '@/lib/forms';

const c = adminSettingsCopy;

function StateNotice({ state }: { state: FormState }) {
  if (state.error) return <Notice tone="error">{state.error}</Notice>;
  if (state.message) return <Notice tone="success">{state.message}</Notice>;
  return null;
}

/**
 * One setting as a text field with "Guardar" and, when it has a value and
 * may be empty (`clearable`), "Quitar" (saves none).
 */
function SettingForm({
  name,
  label,
  hint,
  status,
  value,
  action,
  inputProps,
  testId,
  clearable = true,
}: {
  name: string;
  label: string;
  hint: string;
  status?: string;
  value: string | null;
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  inputProps?: React.ComponentProps<typeof Input>;
  testId: string;
  clearable?: boolean;
}) {
  const id = useId();
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-2" noValidate data-testid={testId}>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-64 flex-1 space-y-1.5">
          <Label htmlFor={`${id}-${name}`} className="block px-1">
            {label}
          </Label>
          <Input
            id={`${id}-${name}`}
            name={name}
            // After a failed save, what the admin typed; else the saved value.
            defaultValue={(state.error ? state.values?.[name] : undefined) ?? value ?? ''}
            aria-describedby={`${id}-hint`}
            {...inputProps}
          />
        </div>
        <Button type="submit" variant="secondary" loading={pending}>
          {c.save}
        </Button>
        {value && clearable && (
          <Button type="submit" name="clear" value="on" variant="plain" disabled={pending}>
            {c.clear}
          </Button>
        )}
      </div>
      <p id={`${id}-hint`} className="px-1 text-footnote text-text-dim">
        {hint}
        {status && <span className="block pt-0.5 text-text">{status}</span>}
      </p>
      <StateNotice state={state} />
    </form>
  );
}

/** The support WhatsApp and hours (I2, D41). */
export function SupportSettingsForms({
  whatsapp,
  hours,
}: {
  whatsapp: string | null;
  hours: string | null;
}) {
  return (
    <div className="space-y-6">
      <SettingForm
        name="whatsapp"
        label={c.whatsappLabel}
        hint={c.whatsappHint}
        status={whatsapp ? c.whatsappCurrent(formatPhone(whatsapp)) : c.whatsappNone}
        value={whatsapp ? formatPhone(whatsapp) : null}
        action={setSupportWhatsappAction}
        inputProps={{ type: 'tel', inputMode: 'tel', autoComplete: 'off', maxLength: 24 }}
        testId="support-whatsapp-form"
      />
      <SettingForm
        name="hours"
        label={c.hoursLabel}
        hint={c.hoursHint}
        value={hours}
        action={setSupportHoursAction}
        inputProps={{ maxLength: SUPPORT_HOURS_MAX_LENGTH }}
        testId="support-hours-form"
      />
    </div>
  );
}

/** Fulmis' fiscal data (I5): with the RFC set, the CFDI are fully validated. */
export function FulmisSettingsForms({ fulmis }: { fulmis: FulmisFiscalData }) {
  const f = freightInvoicesCopy.settings;
  return (
    <div className="space-y-6">
      <SettingForm
        name="rfc"
        label={f.rfcLabel}
        hint={f.rfcHint}
        value={fulmis.rfc}
        action={setFulmisRfcAction}
        inputProps={{ autoComplete: 'off', maxLength: 16, autoCapitalize: 'characters' }}
        testId="fulmis-rfc-form"
      />
      <SettingForm
        name="legalName"
        label={f.legalNameLabel}
        hint={f.legalNameHint}
        value={fulmis.legalName}
        action={setFulmisLegalNameAction}
        inputProps={{ autoComplete: 'off', maxLength: FULMIS_LEGAL_NAME_MAX_LENGTH }}
        testId="fulmis-legal-name-form"
      />
      <SettingForm
        name="taxRegime"
        label={f.taxRegimeLabel}
        hint={f.taxRegimeHint}
        value={fulmis.taxRegime}
        action={setFulmisTaxRegimeAction}
        inputProps={{ autoComplete: 'off', inputMode: 'numeric', maxLength: 3 }}
        testId="fulmis-tax-regime-form"
      />
      <SettingForm
        name="zip"
        label={f.zipLabel}
        hint={f.zipHint}
        value={fulmis.zip}
        action={setFulmisZipAction}
        inputProps={{ autoComplete: 'off', inputMode: 'numeric', maxLength: 5 }}
        testId="fulmis-zip-form"
      />
    </div>
  );
}

/** The thresholds of the alert on leaving the assigned route (T5, D31-E2), in km. */
export function RouteDeviationSettingsForms({
  thresholdKm,
}: {
  thresholdKm: Record<RoutePathSource, number>;
}) {
  const r = routeDeviationCopy.settings;
  const km = (value: number) => String(value);
  return (
    <div className="space-y-6">
      <SettingForm
        name="road"
        label={r.road}
        hint={r.roadHint}
        value={km(thresholdKm.road)}
        action={setRoadDeviationKmAction}
        inputProps={{ inputMode: 'decimal', autoComplete: 'off', maxLength: 5 }}
        testId="route-deviation-road-form"
        clearable={false}
      />
      <SettingForm
        name="approximate"
        label={r.approximate}
        hint={r.approximateHint}
        value={km(thresholdKm.approximate)}
        action={setApproximateDeviationKmAction}
        inputProps={{ inputMode: 'decimal', autoComplete: 'off', maxLength: 5 }}
        testId="route-deviation-approximate-form"
        clearable={false}
      />
    </div>
  );
}

/** The minimum version of the app and where to update it, per platform (AWS17). */
export function AppVersionSettingsForms({
  requirements,
}: {
  requirements: Record<AppPlatform, AppRequirements>;
}) {
  const v = appVersionSettingsCopy;
  return (
    <div className="space-y-6">
      {APP_PLATFORMS.map((platform) => (
        <Fragment key={platform}>
          <SettingForm
            name="version"
            label={v.minVersion[platform]}
            hint={v.minVersionHint}
            value={requirements[platform].minVersion}
            action={setAppMinVersionAction.bind(null, platform)}
            inputProps={{ autoComplete: 'off', inputMode: 'decimal', maxLength: 14 }}
            testId={`app-min-version-${platform}-form`}
          />
          <SettingForm
            name="url"
            label={v.updateUrl[platform]}
            hint={v.updateUrlHint[platform]}
            value={requirements[platform].updateUrl}
            action={setAppUpdateUrlAction.bind(null, platform)}
            inputProps={{ type: 'url', autoComplete: 'off', maxLength: APP_UPDATE_URL_MAX_LENGTH }}
            testId={`app-update-url-${platform}-form`}
          />
        </Fragment>
      ))}
    </div>
  );
}
