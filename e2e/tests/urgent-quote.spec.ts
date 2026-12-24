import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * Urgent quote e2e.
 *
 * Flow:
 *  1. The client opens an eligible load and requests an urgent quote.
 *  2. A second request is a no-op (the button shows the already-requested state).
 *  3. Logistics sees the load with the "Cotización urgente" badge, ordered before
 *     the load that is uncovered within 48h (the existing rule, left untouched).
 *
 * Requires seeded data, provided through environment variables:
 *  - E2E_CLIENT_EMAIL / E2E_CLIENT_PASSWORD: client that owns the loads.
 *  - E2E_LOGISTICS_EMAIL / E2E_LOGISTICS_PASSWORD: logistics user.
 *  - E2E_URGENT_LOAD_ID: client load eligible for an urgent quote, not yet requested.
 *  - E2E_UNCOVERED_48H_LOAD_ID: load without carrier that pickups within 48h.
 */

const clientEmail = process.env.E2E_CLIENT_EMAIL;
const clientPassword = process.env.E2E_CLIENT_PASSWORD;
const logisticsEmail = process.env.E2E_LOGISTICS_EMAIL;
const logisticsPassword = process.env.E2E_LOGISTICS_PASSWORD;
const urgentLoadId = process.env.E2E_URGENT_LOAD_ID;
const uncovered48hLoadId = process.env.E2E_UNCOVERED_48H_LOAD_ID;

const hasConfig = Boolean(
  clientEmail &&
    clientPassword &&
    logisticsEmail &&
    logisticsPassword &&
    urgentLoadId &&
    uncovered48hLoadId,
);

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel(/correo/i).fill(email);
  await page.getByLabel(/contraseña/i).fill(password);
  await page.getByRole('button', { name: /iniciar sesión|entrar|ingresar/i }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

async function newLoggedInPage(
  browser: Browser,
  email: string,
  password: string,
): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await login(page, email, password);
  return { page, close: () => context.close() };
}

test.describe('Urgent quote', () => {
  test.skip(!hasConfig, 'Missing E2E env vars for the urgent quote scenario');

  test('client requests an urgent quote and logistics sees it prioritized next to the 48h load', async ({
    browser,
  }) => {
    // 1. Client requests the urgent quote.
    const client = await newLoggedInPage(browser, clientEmail!, clientPassword!);
    try {
      await client.page.goto(`/cliente/cargas/${urgentLoadId}`);

      const requestButton = client.page.getByRole('button', { name: /cotización urgente/i });
      await expect(requestButton).toBeVisible();
      await requestButton.click();

      await expect(client.page.getByText(/solicitud.*(enviada|registrada)|ya solicitaste/i)).toBeVisible();

      // 2. Idempotent: after reloading, the request cannot be repeated.
      await client.page.reload();
      await expect(client.page.getByRole('button', { name: /cotización urgente/i })).toHaveCount(0);
      await expect(client.page.getByText(/ya solicitaste|solicitud.*(enviada|registrada)/i)).toBeVisible();
    } finally {
      await client.close();
    }

    // 3. Logistics sees the urgent load first, then the 48h load.
    const logistics = await newLoggedInPage(browser, logisticsEmail!, logisticsPassword!);
    try {
      await logistics.page.goto('/logistica/cargas');

      const urgentLink = logistics.page.locator(`a[href*="/logistica/cargas/${urgentLoadId}"]`).first();
      const uncoveredLink = logistics.page
        .locator(`a[href*="/logistica/cargas/${uncovered48hLoadId}"]`)
        .first();

      await expect(urgentLink).toBeVisible();
      await expect(uncoveredLink).toBeVisible();

      const hrefs = await logistics.page
        .locator('a[href*="/logistica/cargas/"]')
        .evaluateAll((anchors) => anchors.map((a) => a.getAttribute('href') ?? ''));

      const urgentIndex = hrefs.findIndex((href) => href.includes(String(urgentLoadId)));
      const uncoveredIndex = hrefs.findIndex((href) => href.includes(String(uncovered48hLoadId)));

      expect(urgentIndex).toBeGreaterThanOrEqual(0);
      expect(uncoveredIndex).toBeGreaterThanOrEqual(0);
      expect(urgentIndex).toBeLessThan(uncoveredIndex);

      // The priority badge shows on the detail page of the urgent load.
      await logistics.page.goto(`/logistica/cargas/${urgentLoadId}`);
      await expect(logistics.page.getByText(/cotización urgente/i).first()).toBeVisible();
    } finally {
      await logistics.close();
    }
  });
});