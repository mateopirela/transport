import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * Carrier selection (item 6): logistics sees recommended carriers, selects two
 * and offers the load; the carrier is notified and can accept or counter-offer.
 *
 * Credentials come from environment variables so no secrets live in the repo.
 * The spec is skipped when they are not configured.
 */

const LOGISTICS_EMAIL = process.env.E2E_LOGISTICS_EMAIL;
const LOGISTICS_PASSWORD = process.env.E2E_LOGISTICS_PASSWORD;
const CARRIER_EMAIL = process.env.E2E_CARRIER_EMAIL;
const CARRIER_PASSWORD = process.env.E2E_CARRIER_PASSWORD;

const hasCredentials = Boolean(
  LOGISTICS_EMAIL && LOGISTICS_PASSWORD && CARRIER_EMAIL && CARRIER_PASSWORD,
);

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel(/correo|email/i).fill(email);
  await page.getByLabel(/contraseña|password/i).fill(password);
  await page.getByRole('button', { name: /iniciar sesión|entrar|ingresar/i }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

async function newSession(browser: Browser, email: string, password: string): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await login(page, email, password);
  return page;
}

test.describe('Selección de transportistas por logística', () => {
  test.skip(!hasCredentials, 'E2E credentials for logistics and carrier are not configured');

  test('logistics offers a load to two carriers and the carrier can respond', async ({
    browser,
  }) => {
    // 1. Logistics opens a load and sees the carriers section.
    const logistics = await newSession(browser, LOGISTICS_EMAIL!, LOGISTICS_PASSWORD!);

    await logistics.goto('/logistica/cargas');
    const loadLink = logistics.locator('a[href^="/logistica/cargas/"]').first();
    await expect(loadLink).toBeVisible();
    const loadHref = await loadLink.getAttribute('href');
    expect(loadHref).toBeTruthy();
    await loadLink.click();

    await expect(logistics.getByRole('heading', { name: /transportistas/i })).toBeVisible();
    await expect(logistics.getByText(/recomendad/i).first()).toBeVisible();

    // 2. Select two recommended carriers.
    const carrierOptions = logistics.getByRole('checkbox');
    await expect(carrierOptions.nth(1)).toBeVisible();
    await carrierOptions.nth(0).check();
    await carrierOptions.nth(1).check();
    await expect(carrierOptions.nth(0)).toBeChecked();
    await expect(carrierOptions.nth(1)).toBeChecked();

    // 3. Offer the load to the selected carriers.
    await logistics.getByRole('button', { name: /ofrecer a seleccionadas/i }).click();
    await expect(logistics.getByRole('status').or(logistics.getByText(/ofrecid|enviad/i))).toBeVisible();

    await logistics.context().close();

    // 4. The carrier receives the notification and opens the offered load.
    const carrier = await newSession(browser, CARRIER_EMAIL!, CARRIER_PASSWORD!);

    await carrier.goto('/notificaciones');
    const notification = carrier
      .getByRole('link', { name: /te (ofrecieron|ofrecio|ofreció)|carga ofrecida|ofrec/i })
      .first();
    await expect(notification).toBeVisible();
    await notification.click();

    // 5. The carrier sees the "offered to you" badge and can accept or counter-offer.
    await expect(carrier.getByText(/te la ofrecieron/i).first()).toBeVisible();
    await expect(carrier.getByRole('button', { name: /aceptar/i })).toBeVisible();
    await expect(
      carrier.getByRole('button', { name: /negociar|contraofert|contraofrecer/i }),
    ).toBeVisible();

    await carrier.context().close();
  });
});