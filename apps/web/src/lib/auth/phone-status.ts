import 'server-only';

import {
  decodeJwtPayload,
  isPhoneAuthEmail,
  parseAccountPhoneStatus,
  resendWaitSeconds,
  type AccountPhoneStatus,
} from '@transport/shared';

import type { Supabase } from '../viewer';
import { cognitoAccess, cognitoAccountFlows } from './cognito';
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

/** Whether the caller is an operator without an email, who signs in with their phone (X7). Only for the copy. */
export async function signsInWithPhone(supabase: Supabase): Promise<boolean> {
  if (cognitoAccountFlows()) {
    const session = await (await cognitoAccess())?.sessions.current().catch(() => null);
    const email = session ? decodeJwtPayload(session.accessToken)?.app_email : null;
    return typeof email === 'string' && isPhoneAuthEmail(email);
  }
  const { data } = await supabase.auth.getClaims();
  return isPhoneAuthEmail(data?.claims.email);
}
