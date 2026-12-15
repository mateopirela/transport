import { expect, test } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import {
  parseAccountPhoneStatus,
  phoneAuthEmail,
  phoneVerificationError,
  type Database,
} from '@transport/shared';

import { DEMO_PASSWORD, users } from '../support/demo';
import { supabaseSettings } from '../support/env';

// W1 (plan-ola-w.md): the base of the identity block. Its screens are the
// web's (W3) and the app's (W4); here the pieces that only exist with the
// real Supabase Auth are checked with its API, as the screens will use it:
//   * an account confirms its phone with a code (updateUser and verifyOtp),
//     the profile learns it, and a phone another account confirmed is refused;
//   * so does an operator who only has a phone, who signs in with the phone
//     they confirmed last (X7).
// No SMS is sent: supabase/config.toml has fixed codes for made-up phones.
// The setting auth.phone_verification stays off, so no other spec notices.

const CODE = '123456';
/** A phone with a fixed code that no account of the seed has. */
const FREE_PHONE = '+528110000099';

async function signedIn(email: string) {
  const { url, anonKey } = supabaseSettings();
  const client = createClient<Database>(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.signInWithPassword({ email, password: DEMO_PASSWORD });
  if (error) throw error;
  return { client, id: data.user.id };
}

type Account = Awaited<ReturnType<typeof signedIn>>;

async function statusOf({ client }: Account) {
  const { data, error } = await client.rpc('account_phone_status');
  if (error) throw error;
  return parseAccountPhoneStatus(data);
}

async function setPhone({ client, id }: Account, phone: string) {
  const { error } = await client.from('profiles').update({ phone }).eq('id', id);
  if (error) throw error;
}

test('an account confirms its phone with a code, and changing it asks again', async () => {
  const andrea = await signedIn(users.andrea);
  const before = await statusOf(andrea);
  expect(before).toEqual({ required: false, verified: false, phone: '+528110000014' });
  const phone = before?.phone ?? '';

  await test.step('a wrong code confirms nothing', async () => {
    expect((await andrea.client.auth.updateUser({ phone })).error).toBeNull();
    const { error } = await andrea.client.auth.verifyOtp({
      phone,
      token: '000000',
      type: 'phone_change',
    });
    expect(phoneVerificationError(error)).toBe('code_rejected');
    expect((await statusOf(andrea))?.verified).toBe(false);
  });

  await test.step('the right one does, and the session goes on', async () => {
    const { error } = await andrea.client.auth.verifyOtp({
      phone,
      token: CODE,
      type: 'phone_change',
    });
    expect(error).toBeNull();
    expect((await statusOf(andrea))?.verified).toBe(true);
  });

  await test.step('another phone has to be confirmed; the old one still is', async () => {
    await setPhone(andrea, FREE_PHONE);
    expect(await statusOf(andrea)).toEqual({
      required: false,
      verified: false,
      phone: FREE_PHONE,
    });
    await setPhone(andrea, phone);
    expect((await statusOf(andrea))?.verified).toBe(true);
  });

  await test.step('another account cannot confirm it, and says so', async () => {
    const hector = await signedIn(users.hector);
    const own = (await statusOf(hector))?.phone ?? '';
    await setPhone(hector, phone);
    expect((await statusOf(hector))?.verified).toBe(false);
    const { error } = await hector.client.auth.updateUser({ phone });
    expect(phoneVerificationError(error)).toBe('phone_taken');
    await setPhone(hector, own);
  });

  await test.step('it still signs in with its email and password', async () => {
    await signedIn(users.andrea);
  });
});

test('an operator without an email confirms the phone of the invitation', async () => {
  const ivan = await signedIn('528110000013@tel.transport.invalid');
  const phone = '+528110000013';
  expect((await ivan.client.auth.updateUser({ phone })).error).toBeNull();
  const { error } = await ivan.client.auth.verifyOtp({ phone, token: CODE, type: 'phone_change' });
  expect(error).toBeNull();
  expect((await statusOf(ivan))?.verified).toBe(true);
  await signedIn('528110000013@tel.transport.invalid');
});

test('an operator without an email signs in with the new phone and no longer with the old one', async () => {
  const OLD = '+528110000013';
  const confirm = async ({ client }: Account, phone: string) => {
    // Auth waits 5 seconds between two codes of an account (max_frequency).
    await expect(async () => {
      expect((await client.auth.updateUser({ phone })).error).toBeNull();
    }).toPass({ intervals: [1_000], timeout: 15_000 });
    const { error } = await client.auth.verifyOtp({ phone, token: CODE, type: 'phone_change' });
    expect(error).toBeNull();
  };
  const ivan = await signedIn(phoneAuthEmail(OLD));

  await test.step('writing another phone changes nothing until its code', async () => {
    await setPhone(ivan, FREE_PHONE);
    await signedIn(phoneAuthEmail(OLD));
  });

  await test.step('the confirmed phone is how he signs in, and the session goes on', async () => {
    await confirm(ivan, FREE_PHONE);
    expect((await statusOf(ivan))?.verified).toBe(true);
    expect((await signedIn(phoneAuthEmail(FREE_PHONE))).id).toBe(ivan.id);
    await expect(signedIn(phoneAuthEmail(OLD))).rejects.toThrow();
    const { data } = await ivan.client.auth.refreshSession();
    expect(data.user?.email).toBe(phoneAuthEmail(FREE_PHONE));
    expect((await ivan.client.rpc('phone_login_taken')).data).toBe(false);
  });

  await test.step('back to the phone of the seed, the same way', async () => {
    await setPhone(ivan, OLD);
    await confirm(ivan, OLD);
    expect((await signedIn(phoneAuthEmail(OLD))).id).toBe(ivan.id);
  });
});
