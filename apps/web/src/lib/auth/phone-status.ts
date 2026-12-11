import 'server-only';

import {
  parseAccountPhoneStatus,
  resendWaitSeconds,
  type AccountPhoneStatus,
} from '@transport/shared';

import type { Supabase } from '../viewer';
import { sentPhoneCode } from './phone-code';

/** Where the caller stands with its phone (account_phone_status), or null when it cannot be read. */
export async function readPhoneStatus(supabase: Supabase): Promise<AccountPhoneStatus | null> {
  const { data, error } = await supabase.rpc('account_phone_status');
  return error ? null : parseAccountPhoneStatus(data);
}

/**
 * Whether a code is already on its way to `phone`, so a reload (a person who
 * went to read the SMS and came back) keeps the field of the code instead of
 * asking to send it again; and the seconds until another one may be sent.
 */
export async function phoneCodeProgress(
  supabase: Supabase,
  phone: string | null,
): Promise<{ sent: boolean; waitSeconds: number }> {
  const now = Date.now();
  const { data } = await supabase.auth.getUser();
  const sentAt = sentPhoneCode(data.user, phone, now);
  return { sent: sentAt !== null, waitSeconds: resendWaitSeconds(sentAt, now) };
}
