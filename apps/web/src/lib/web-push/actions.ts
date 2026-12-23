'use server';

import { webPushSubscriptionSchema, type WebPushSubscription } from '@transport/shared';

import { createClient } from '../supabase/server';

/** `refused`: this account or session may not have it; `failed`: it may work later. */
export type RegisterResult = 'ok' | 'refused' | 'failed';

/** Saves this browser for the caller. Postgres decides who may (M4: only Logística). */
export async function registerWebPush(subscription: WebPushSubscription): Promise<RegisterResult> {
  const parsed = webPushSubscriptionSchema.safeParse(subscription);
  if (!parsed.success) return 'refused';
  const supabase = await createClient();
  if (!supabase) return 'failed';
  const { error } = await supabase.rpc('register_web_push_subscription', {
    p_endpoint: parsed.data.endpoint,
    p_p256dh: parsed.data.p256dh,
    p_auth: parsed.data.auth,
  });
  if (!error) return 'ok';
  return error.code === '42501' || error.code === '22023' ? 'refused' : 'failed';
}

/** Forgets this browser: the caller's, or the one another account left in it. */
export async function unregisterWebPush(
  subscription: Pick<WebPushSubscription, 'endpoint' | 'auth'>,
): Promise<boolean> {
  const parsed = webPushSubscriptionSchema
    .pick({ endpoint: true, auth: true })
    .safeParse(subscription);
  // Postgres never saved such a one.
  if (!parsed.success) return true;
  const supabase = await createClient();
  if (!supabase) return false;
  const { error } = await supabase.rpc('unregister_web_push_subscription', {
    p_endpoint: parsed.data.endpoint,
    p_auth: parsed.data.auth,
  });
  return !error;
}
