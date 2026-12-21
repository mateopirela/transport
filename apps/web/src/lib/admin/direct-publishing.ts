// The switch of loads.direct_publishing in /admin/ajustes (X3, D39-E1). Pure:
// what the form sends and what the dialog says. admin_set_platform_setting is
// what checks the admin and the value, and the change is audited.
import { directPublishingCopy } from '@transport/shared';

const c = directPublishingCopy;

/** Who posts a load. Only Logística loads can ever skip review. */
export type LoadPosterKind = 'logistics' | 'shipper';

/**
 * Whether the direct-publishing setting applies to a load. It never applies to
 * shipper loads: those always go to Logística (pending quote) and are only
 * visible to carriers after Logística publishes them. The database enforces the
 * same rule; this is the pure counterpart for the app.
 */
export function directPublishingApplies(poster: LoadPosterKind, settingOn: boolean): boolean {
  if (poster === 'shipper') return false;
  return settingOn;
}

/** The value the form sends: `true` or `false`, anything else is not a choice. */
export function parseSwitchValue(value: FormDataEntryValue | null): boolean | null {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return null;
}

/** What the dialog says to move the setting away from `on`. */
export function directPublishingDialog(on: boolean): {
  trigger: string;
  title: string;
  body: string;
} {
  return on
    ? { trigger: c.turnOff, title: c.offTitle, body: c.offBody }
    : { trigger: c.turnOn, title: c.onTitle, body: c.onBody };
}

/** The message once the setting is saved as `on`. */
export function directPublishingDone(on: boolean): string {
  return on ? c.onDone : c.offDone;
}
