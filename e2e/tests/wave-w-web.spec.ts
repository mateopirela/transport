import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import {
  adminCopy,
  companyAddressCopy,
  PHONE_VERIFICATION_SETTING,
  phoneVerificationCopy,
  TERMS_VERSION,
  userRoleLabels,
  validationMessages,
  waveWWebCopy,
} from '@transport/shared';

import { signInAsStaff } from '../support/actors';
import { DEMO_PASSWORD } from '../support/demo';
import { supabaseSettings } from '../support/env';
import { waitForConfirmationPath } from '../support/mailpit';
import { confirmDialog, signInOnWeb, waitForHydration } from '../support/web';

// The web of wave W (W3, docs/plan-ola-w.md):
//   * the admin turns on the phone by SMS in Ajustes, Ana confirms hers with
//     the code before her panel, and the staff is never held (D15-E4);
//   * the admin gives and takes the role of Logística in Usuarios (D39-E1);
//   * an approved client and an approved Gerente write the address of their
//     company (D57).
// The QR of the INE is in onboarding-steps.spec.ts and the area of Logística
// in logistics.spec.ts. No SMS is sent: supabase/config.toml has a fixed code
// for Ana's made-up phone.

const p = phoneVerificationCopy;
const CODE = '123456';

test.afterAll(async () => {
  // Off again, also when the test failed halfway: the other specs sign in.
  const admin = await signInAsStaff('admin');
  const { error } = await admin.rpc('admin_set_platform_setting', {
    p_key: PHONE_VERIFICATION_SETTING,
    p_value: false,
  });
  if (error) throw new Error(error.message);
});

/** Presses the switch of Ajustes and confirms it. */
async function switchSetting(admin: Page, button: string) {
  const setting = admin.getByTestId('phone-verification-setting');
  await setting.getByRole('button', { name: button }).click();
  await confirmDialog(admin, button);
}

test('with the setting on, an account confirms its phone before its panel', async ({
  page,
  browser,
}) => {
  const w = waveWWebCopy.phoneSetting;
  const admin = await browser.newPage();
  await test.step('the admin turns it on in Ajustes, and is not held by it', async () => {
    await signInOnWeb(admin, 'admin');
    await admin.goto('/admin/ajustes');
    await switchSetting(admin, w.turnOn);
    await expect(admin.getByText(w.onDone)).toBeVisible();
    await admin.goto('/admin');
    await expect(admin).toHaveURL(/\/admin$/u);
  });

  await test.step('Ana signs in and lands on her phone, whatever she asked for', async () => {
    await signInOnWeb(page, 'ana', '/cliente/cargas?estado=published');
    await expect(page).toHaveURL(/\/confirmar-telefono\?next=/u);
    await expect(page.getByRole('heading', { name: p.title })).toBeVisible();
    await page.getByRole('button', { name: p.send, exact: true }).click();
    await expect(page.getByLabel(p.codeLabel)).toBeVisible();
    // Another one has to wait.
    await expect(page.getByRole('button', { name: p.resend })).toBeDisabled();
  });

  await test.step('a reload keeps the field of the code', async () => {
    await page.reload();
    await expect(page.getByLabel(p.codeLabel)).toBeVisible();
  });

  await test.step('a wrong code is said on its field', async () => {
    await page.getByLabel(p.codeLabel).fill('000000');
    await page.getByRole('button', { name: p.submit }).click();
    await expect(page.getByText(p.errors.code_rejected)).toBeVisible();
    await page.goto('/cliente');
    await expect(page).toHaveURL(/\/confirmar-telefono\?next=%2Fcliente$/u);
  });

  await test.step('the right one opens the page she had asked for', async () => {
    await page.goto('/confirmar-telefono?next=%2Fcliente%2Fcargas%3Festado%3Dpublished');
    await page.getByLabel(p.codeLabel).fill(CODE);
    await page.getByRole('button', { name: p.submit }).click();
    await expect(page).toHaveURL(/\/cliente\/cargas\?estado=published$/u);
    await page.goto('/confirmar-telefono');
    await expect(page).toHaveURL(/\/cliente$/u);
  });

  await test.step('off again, nobody is asked', async () => {
    await admin.goto('/admin/ajustes');
    await switchSetting(admin, w.turnOff);
    await expect(admin.getByText(w.offDone)).toBeVisible();
    await admin.close();
    const luis = await browser.newPage();
    await signInOnWeb(luis, 'luis');
    await expect(luis).toHaveURL(/\/cliente$/u);
    await luis.close();
  });
});

test('the admin gives and takes the role of Logística', async ({ page }) => {
  const c = waveWWebCopy.logisticsRole;
  const run = Date.now();
  const name = `Juana Logística ${run}`;
  const email = `juana.logistica.${run}@demo.test`;

  await test.step('an account without a company', async () => {
    const { url, anonKey } = supabaseSettings();
    const client = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error } = await client.auth.signUp({
      email,
      password: DEMO_PASSWORD,
      options: {
        data: {
          role: 'shipper',
          full_name: name,
          phone: '+528155550177',
          terms_version: TERMS_VERSION,
        },
      },
    });
    expect(error).toBeNull();
    await page.goto(await waitForConfirmationPath(email));
    await page.context().clearCookies();
  });

  await signInOnWeb(page, 'admin');
  const row = page.getByRole('row').filter({ hasText: email });
  await test.step('the admin gives it, asking first', async () => {
    await page.goto(`/admin/usuarios?q=${encodeURIComponent(email)}`);
    await row.getByRole('button', { name: c.give }).click();
    await expect(page.getByText(c.giveTitle(name))).toBeVisible();
    await confirmDialog(page, c.give);
    await expect(row).toContainText(userRoleLabels.logistics);
  });

  await test.step('and takes it: the account is a client again', async () => {
    await row.getByRole('button', { name: c.take }).click();
    await confirmDialog(page, c.take);
    await expect(row).toContainText(userRoleLabels.shipper);
  });

  await test.step('an account with a company has no such button', async () => {
    await page.goto('/admin/usuarios?q=ana.garza%40demo.test');
    await expect(page.getByRole('link', { name: adminCopy.users.manage })).toBeVisible();
    await expect(page.getByRole('button', { name: c.give })).toHaveCount(0);
  });
});

test('an approved company writes its address', async ({ page, browser }) => {
  const c = companyAddressCopy;
  await test.step('the client, with its fiscal address', async () => {
    await signInOnWeb(page, 'luis');
    await page.goto('/cliente/empresa');
    const form = page.getByTestId('company-address');
    await waitForHydration(form.getByLabel(c.label));
    await form.getByLabel(c.label).fill('Corta');
    await form.getByRole('button', { name: c.save }).click();
    await expect(form.getByText(c.tooShort)).toBeVisible();
    await form.getByRole('button', { name: c.sameAsFiscal }).click();
    await expect(form.getByLabel(c.label)).not.toHaveValue('Corta');
    const address = await form.getByLabel(c.label).inputValue();
    await form.getByRole('button', { name: c.save }).click();
    await expect(form.getByText(c.saved)).toBeVisible();
    await page.reload();
    await expect(form.getByLabel(c.label)).toHaveValue(address);
  });

  await test.step('the Gerente, another one', async () => {
    const jorge = await browser.newPage();
    await signInOnWeb(jorge, 'jorge');
    await jorge.goto('/transportista/empresa');
    const form = jorge.getByTestId('company-address');
    await waitForHydration(form.getByLabel(c.label));
    await form.getByLabel(c.label).fill('');
    await form.getByRole('button', { name: c.save }).click();
    await expect(form.getByText(validationMessages.required)).toBeVisible();
    await form.getByLabel(c.label).fill('Patio Norte, Carretera a Laredo km 14, Escobedo, N.L.');
    await form.getByRole('button', { name: c.save }).click();
    await expect(form.getByText(c.saved)).toBeVisible();
    await jorge.close();
  });
});
