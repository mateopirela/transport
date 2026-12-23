import { expect, test, type Locator, type Page } from '@playwright/test';
import { shellCopy, uiCopy, webPushCopy } from '@transport/shared';

import { signInAs } from '../support/actors';
import { createEmployee, lettersFor, type Employee } from '../support/employees';
import { passSecondFactorOnWeb, signInOnWeb } from '../support/web';
import { simulatePushService } from '../support/web-push';

// Avisos en el navegador (M4, M-D2). Two employees of Logística on the same
// browser: the second one never keeps the notices of the first, and none are
// left after signing out. What each account has is read with its own session.
// The dispatcher and the claim that sends only to these rows are in the
// function's tests and in the pgTAP suite 140.

const run = Date.now();
const INBOX = '/logistica/notificaciones';

const employee = (seed: string, phone: string) =>
  createEmployee({
    fullName: lettersFor(run, seed),
    email: `${seed.toLowerCase()}.push.${run}@demo.test`,
    phone,
    permissions: ['loads.view', 'notifications.view'],
  });

/** The browsers where this account gets its notices. */
async function browsersOf({ client }: Employee): Promise<number> {
  const { data, error } = await client.from('web_push_subscriptions').select('id');
  if (error) throw new Error(error.message);
  return data.length;
}

const appears = (target: Locator) =>
  target.waitFor({ timeout: 10_000 }).then(
    () => true,
    () => false,
  );

async function signOut(page: Page): Promise<void> {
  await page.getByRole('button', { name: uiCopy.account }).click();
  await page.getByRole('button', { name: shellCopy.signOut }).click();
  await expect(page).toHaveURL(/\/login/u);
}

test('the browser notices stay with the account that turned them on', async ({ browser }) => {
  const ana = await employee('Ana', '8155550191');
  const berta = await employee('Berta', '8155550192');
  const context = await browser.newContext({ locale: 'es-MX', timezoneId: 'America/Mexico_City' });
  await simulatePushService(context, run);
  const page = await context.newPage();
  const card = page.getByTestId('web-push');
  const activate = page.getByRole('button', { name: webPushCopy.activate });

  await test.step('Ana turns them on, and they stay on after a reload', async () => {
    await signInOnWeb(page, ana, INBOX);
    await passSecondFactorOnWeb(page, ana.totpKey);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    // Only a web server that Playwright did not start can lack the key; CI always starts its own.
    test.skip(
      !process.env.CI && !(await appears(activate)),
      'the web server under test has no VAPID_PUBLIC_KEY: start it with one (.env.example)',
    );
    await activate.click();
    await expect(card.getByText(webPushCopy.active)).toBeVisible();
    expect(await browsersOf(ana)).toBe(1);
    await page.reload();
    await expect(card.getByText(webPushCopy.active)).toBeVisible();
  });

  await test.step('signing out leaves none on', async () => {
    await signOut(page);
    expect(await browsersOf(ana)).toBe(0);
  });

  await test.step('Berta signs in over a session of Ana that never signed out', async () => {
    await signInOnWeb(page, ana, INBOX);
    await passSecondFactorOnWeb(page, ana.totpKey);
    await activate.click();
    await expect(card.getByText(webPushCopy.active)).toBeVisible();
    expect(await browsersOf(ana)).toBe(1);

    // The session is lost without "Cerrar sesión": the browser keeps the notices on.
    await context.clearCookies();
    await signInOnWeb(page, berta, INBOX);
    await expect(page).toHaveURL(/\/segundo-factor/u);
    // Before Berta types the code, Ana's are already off.
    await expect.poll(() => browsersOf(ana)).toBe(0);
    await passSecondFactorOnWeb(page, berta.totpKey);
    await expect(activate).toBeVisible();
    expect(await browsersOf(berta)).toBe(0);
  });

  await test.step('Berta has to turn them on, and off, by herself', async () => {
    await activate.click();
    await expect(card.getByText(webPushCopy.active)).toBeVisible();
    expect(await browsersOf(berta)).toBe(1);
    expect(await browsersOf(ana)).toBe(0);
    await card.getByRole('button', { name: webPushCopy.deactivate }).click();
    await expect(activate).toBeVisible();
    expect(await browsersOf(berta)).toBe(0);
  });

  await context.close();
});

test('a client has no browser notices, on the page or through the API', async ({ page }) => {
  await signInOnWeb(page, 'ana', '/cliente/notificaciones');
  await expect(page).toHaveURL(/\/cliente\/notificaciones/u);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByTestId('web-push')).toHaveCount(0);

  const client = await signInAs('ana');
  const { error } = await client.rpc('register_web_push_subscription', {
    p_endpoint: `https://fcm.googleapis.com/fcm/send/e2e-client-${run}`,
    p_p256dh: 'B'.padEnd(87, 'A'),
    p_auth: 'A'.repeat(22),
  });
  expect(error?.code).toBe('42501');
});
