import { expect, test } from '@playwright/test';
import { adminBillingCopy, adminPanelCopy, billingCopy, shellCopy } from '@transport/shared';

import { signInOnWeb } from '../support/web';

// No subscription for anyone (T2, D24-E2): the screens of H3 are gone from
// the web. Jorge (Gerente) and Andrea (Coordinadora) have no "Suscripción"
// in their menu and no notice about it, and the old address takes them to
// their home; the admin has no "Suscripciones" in the menu, the old address
// takes them to the admin's home and "Ajustes" has no subscription section.
// The billing tables and the Stripe functions stay in the backend, unused
// (T1 switched them off; pgTAP suite 44).

test('nobody sees a subscription: no menu entry, no notice, and the old addresses redirect', async ({
  page,
  browser,
}) => {
  await test.step('Jorge has no "Suscripción" and the old address goes home', async () => {
    await signInOnWeb(page, 'jorge');
    await expect(page).toHaveURL(/\/transportista$/u);
    await expect(page.getByRole('link', { name: billingCopy.title, exact: true })).toHaveCount(0);
    await expect(page.getByTestId('billing-banner')).toHaveCount(0);
    await page.goto('/transportista/suscripcion');
    await expect(page).toHaveURL(/\/transportista$/u);
    await expect(page.getByTestId('subscription-status')).toHaveCount(0);
  });

  await test.step('Andrea neither', async () => {
    const andrea = await browser.newPage();
    await signInOnWeb(andrea, 'andrea');
    await expect(andrea.getByText(shellCopy.coordinatorArea).first()).toBeVisible();
    await expect(andrea.getByRole('link', { name: billingCopy.title, exact: true })).toHaveCount(0);
    await andrea.goto('/transportista/suscripcion');
    await expect(andrea).toHaveURL(/\/transportista$/u);
    await andrea.close();
  });

  await test.step('the admin has no "Suscripciones" nor a subscription section in Ajustes', async () => {
    const admin = await browser.newPage();
    await signInOnWeb(admin, 'admin');
    await expect(admin.getByRole('link', { name: adminBillingCopy.nav })).toHaveCount(0);
    await admin.goto('/admin/suscripciones');
    await expect(admin).toHaveURL(/\/admin$/u);
    await admin.goto('/admin/ajustes');
    await expect(
      admin.getByRole('heading', { name: adminPanelCopy.settings.commission }),
    ).toBeVisible();
    await expect(
      admin.getByRole('heading', { name: adminPanelCopy.settings.subscription }),
    ).toHaveCount(0);
    await expect(admin.getByLabel(adminBillingCopy.pilotEndsAt)).toHaveCount(0);
    await admin.close();
  });
});
