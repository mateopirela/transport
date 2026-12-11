// What Supabase Auth keeps about the last code it sent to a phone. Pure.

/** How long the field of a code sent before stays on the screen after a reload. */
export const PHONE_CODE_KEPT_MS = 10 * 60_000;

/** The digits of a phone: Auth stores it without the plus sign. */
const digits = (phone: string) => phone.replace(/\D/gu, '');

/**
 * When the last code went to `phone` (epoch ms), read from the user Supabase
 * Auth returns (`new_phone`, `phone_change_sent_at`), or null when there is
 * none, it went to another phone or it is old.
 */
export function sentPhoneCode(user: unknown, phone: string | null, now: number): number | null {
  if (!phone || typeof user !== 'object' || user === null) return null;
  const { new_phone: newPhone, phone_change_sent_at: sentAt } = user as Record<string, unknown>;
  if (typeof newPhone !== 'string' || typeof sentAt !== 'string') return null;
  if (digits(newPhone) !== digits(phone)) return null;
  const at = Date.parse(sentAt);
  return Number.isFinite(at) && now - at < PHONE_CODE_KEPT_MS ? at : null;
}
