'use server';

import {
  adminSettingsCopy,
  APP_PLATFORMS,
  APP_VERSION_SETTING_KEYS,
  appVersionSettingsCopy,
  authErrors,
  CSF_CHECK_MODES,
  CSF_CHECK_SETTING,
  csfCheckCopy,
  FULMIS_SETTING_KEYS,
  freightInvoicesCopy,
  normalizeFulmisSetting,
  type FulmisSettingField,
  isAppUpdateUrl,
  isAppVersion,
  isValidSupportHours,
  normalizeSupportWhatsapp,
  parseDeviationKm,
  PHONE_VERIFICATION_SETTING,
  ROUTE_DEVIATION_SETTING_KEYS,
  routeDeviationCopy,
  SUPPORT_SETTING_KEYS,
  waveWWebCopy,
  type AppPlatform,
  type RoutePathSource,
} from '@transport/shared';
import { revalidatePath } from 'next/cache';

import type { FormState } from '../forms';
import { createClient } from '../supabase/server';

// Server actions of /admin/ajustes and /logistica/ajustes (I2): the support
// number and hours; and (I5) Fulmis' fiscal data. The guard lives in the
// database: admin_set_platform_setting accepts the admin and the Logistics
// owner (…_logistics_owner_admin.sql), refuses everybody else (42501) and
// validates each value again (…_pilot_support.sql, …_freight_invoices.sql);
// every change is audited. T5: the thresholds of the route deviation.

const c = adminSettingsCopy;

async function setSetting(
  key: string,
  value: string | number | boolean | null,
  invalid: string,
): Promise<FormState> {
  const supabase = await createClient();
  if (!supabase) return { error: authErrors.notConfigured };
  const { error } = await supabase.rpc('admin_set_platform_setting', {
    p_key: key,
    p_value: value as never,
  });
  if (error) {
    if (error.code === '42501') return { error: c.errors.notAdmin };
    if (error.code === '22023') return { error: invalid };
    return { error: c.errors.generic };
  }
  // "Ayuda" is in the account menu of every signed-in screen.
  revalidatePath('/', 'layout');
  // Both screens that edit the settings (admin and the Logistics owner).
  revalidatePath('/admin/ajustes');
  revalidatePath('/logistica/ajustes');
  return { message: c.saved };
}

/**
 * A failed save gives back what the admin typed, so the form shows it again
 * instead of the saved value (React resets the fields after an action).
 */
function keepTyped(state: FormState, name: string, typed: string): FormState {
  return state.error ? { ...state, values: { [name]: typed } } : state;
}

/** The support WhatsApp: a phone (normalized to E.164) or, with "Quitar", none. */
export async function setSupportWhatsappAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  if (formData.get('clear') === 'on') {
    return setSetting(SUPPORT_SETTING_KEYS.whatsapp, null, c.errors.invalidPhone);
  }
  const typed = String(formData.get('whatsapp') ?? '');
  const phone = normalizeSupportWhatsapp(typed);
  const state = phone
    ? await setSetting(SUPPORT_SETTING_KEYS.whatsapp, phone, c.errors.invalidPhone)
    : { error: c.errors.invalidPhone };
  return keepTyped(state, 'whatsapp', typed);
}

/** The support hours (1 to 200 characters) or, with "Quitar", none. */
export async function setSupportHoursAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  if (formData.get('clear') === 'on') {
    return setSetting(SUPPORT_SETTING_KEYS.hours, null, c.errors.invalidHours);
  }
  const hours = String(formData.get('hours') ?? '');
  const state = isValidSupportHours(hours)
    ? await setSetting(SUPPORT_SETTING_KEYS.hours, hours.trim(), c.errors.invalidHours)
    : { error: c.errors.invalidHours };
  return keepTyped(state, 'hours', hours);
}

/** Whether every account confirms its phone with a code by SMS (W3, D15-E4). */
export async function setPhoneVerificationAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const on = formData.get('on');
  if (on !== 'true' && on !== 'false') return { error: c.errors.generic };
  const state = await setSetting(PHONE_VERIFICATION_SETTING, on === 'true', c.errors.generic);
  const { onDone, offDone } = waveWWebCopy.phoneSetting;
  return state.error ? state : { message: on === 'true' ? onDone : offDone };
}

/** What is done with each new constancia: nothing, check it, or check it and approve it (M3). */
export async function setCsfCheckAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const mode = CSF_CHECK_MODES.find((known) => known === formData.get('mode'));
  if (!mode) return { error: c.errors.generic };
  const state = await setSetting(CSF_CHECK_SETTING, mode, c.errors.generic);
  return state.error ? state : { message: csfCheckCopy.setting.done };
}

/** One of Fulmis' fiscal data (I5), normalized as Postgres saves it, or with "Quitar", none. */
async function setFulmisSetting(field: FulmisSettingField, formData: FormData): Promise<FormState> {
  const invalid = freightInvoicesCopy.settings.invalid[field];
  if (formData.get('clear') === 'on') return setSetting(FULMIS_SETTING_KEYS[field], null, invalid);
  const typed = String(formData.get(field) ?? '');
  const value = normalizeFulmisSetting(field, typed);
  const state = value
    ? await setSetting(FULMIS_SETTING_KEYS[field], value, invalid)
    : { error: invalid };
  return keepTyped(state, field, typed);
}

export async function setFulmisRfcAction(_prev: FormState, formData: FormData): Promise<FormState> {
  return setFulmisSetting('rfc', formData);
}

export async function setFulmisLegalNameAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  return setFulmisSetting('legalName', formData);
}

export async function setFulmisTaxRegimeAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  return setFulmisSetting('taxRegime', formData);
}

export async function setFulmisZipAction(_prev: FormState, formData: FormData): Promise<FormState> {
  return setFulmisSetting('zip', formData);
}

/** A threshold of the route deviation (T5): km from 1 to 100, one decimal at most. */
async function setDeviationKm(source: RoutePathSource, formData: FormData): Promise<FormState> {
  const invalid = routeDeviationCopy.settings.invalid;
  const typed = String(formData.get(source) ?? '');
  const km = parseDeviationKm(typed);
  const state =
    km === null
      ? { error: invalid }
      : await setSetting(ROUTE_DEVIATION_SETTING_KEYS[source], km, invalid);
  return keepTyped(state, source, typed);
}

export async function setRoadDeviationKmAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  return setDeviationKm('road', formData);
}

export async function setApproximateDeviationKmAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  return setDeviationKm('approximate', formData);
}

// The platform is bound by the form, but a Server Action is a public
// endpoint: anything else than the two platforms is refused.
const isAppPlatform = (value: unknown): value is AppPlatform =>
  APP_PLATFORMS.some((platform) => platform === value);

/**
 * The oldest version of the app that still opens on a platform (AWS17) or,
 * with "Quitar", none.
 */
export async function setAppMinVersionAction(
  platform: AppPlatform,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  if (!isAppPlatform(platform)) return { error: c.errors.generic };
  const key = APP_VERSION_SETTING_KEYS[platform].minVersion;
  const invalid = appVersionSettingsCopy.minVersionInvalid;
  if (formData.get('clear') === 'on') return setSetting(key, null, invalid);
  const typed = String(formData.get('version') ?? '');
  const version = typed.trim();
  const state = isAppVersion(version)
    ? await setSetting(key, version, invalid)
    : { error: invalid };
  return keepTyped(state, 'version', typed);
}

/** Where the blocked app sends people to update (AWS17) or, with "Quitar", nowhere. */
export async function setAppUpdateUrlAction(
  platform: AppPlatform,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  if (!isAppPlatform(platform)) return { error: c.errors.generic };
  const key = APP_VERSION_SETTING_KEYS[platform].updateUrl;
  const invalid = appVersionSettingsCopy.updateUrlInvalid;
  if (formData.get('clear') === 'on') return setSetting(key, null, invalid);
  const typed = String(formData.get('url') ?? '');
  const url = typed.trim();
  const state = isAppUpdateUrl(url) ? await setSetting(key, url, invalid) : { error: invalid };
  return keepTyped(state, 'url', typed);
}
