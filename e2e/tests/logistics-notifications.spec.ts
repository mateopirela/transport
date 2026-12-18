import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

/**
 * Demo flow for logistics notifications and permission isolation.
 *
 * Credentials come from the environment so no secrets live in the repo. If they
 * are missing, the suite skips instead of failing (graceful degradation).
 *
 *   E2E_CLIENT_EMAIL / E2E_CLIENT_PASSWORD
 *   E2E_LOGISTICS_EMAIL / E2E_LOGISTICS_PASSWORD
 *   E2E_CARRIER_EMAIL / E2E_CARRIER_PASSWORD
 *   E2E_EMPLOYEE_NOPERM_EMAIL / E2E_EMPLOYEE_NOPERM_PASSWORD
 */

interface Credentials {
  email: string;
  password: string;
}

function credentialsFor(prefix: string): Credentials | null {
  const email = process.env[`${prefix}_EMAIL`];
  const password = process.env[`${prefix}_PASSWORD`];
  return email && password ? { email, password } : null;
}

const clientCreds = credentialsFor('E2E_CLIENT');
const logisticsCreds = credentialsFor('E2E_LOGISTICS');
const carrierCreds = credentialsFor('E2E_CARRIER');
const employeeCreds = credentialsFor('E2E_EMPLOYEE_NOPERM');

const configured = Boolean(clientCreds && logisticsCreds && carrierCreds && employeeCreds);

const RUN_ID = Date.now().toString(36);
const ORIGIN = 'Monterrey, NL';
const DESTINATION = 'Guadalajara, JAL';
const CARGO_DESCRIPTION = `Demo notificaciones ${RUN_ID}`;

async function signIn(page: Page, creds: Credentials): Promise<void> {
  await page.goto('/login');
  await page.getByLabel(/correo|email/i).fill(creds.email);
  await page.getByLabel(/contraseña|password/i).fill(creds.password);
  await page.getByRole('button', { name: /iniciar sesión|entrar|ingresar/i }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

async function openSession(browser: Browser, creds: Credentials): Promise<{
  context: BrowserContext;
  page: Page;
}> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, creds);
  return { context, page };
}

async function openInbox(page: Page): Promise<void> {
  await page.goto('/logistica/notificaciones');
  await expect(page.getByRole('heading', { name: /notificaciones/i })).toBeVisible();
}

test.describe('logistics notifications demo flow', () => {
  test.describe.configure({ mode: 'serial' });
  test.skip(!configured, 'E2E credentials for client, logistics, carrier and employee are not set');

  let loadPath = '';

  test('client submits a load and logistics receives an in-app notification', async ({
    browser,
  }) => {
    const client = await openSession(browser, clientCreds as Credentials);
    try {
      await test.step('client creates and submits the load', async () => {
        await client.page.goto('/cliente/cargas/nueva');
        await client.page.getByLabel(/origen/i).fill(ORIGIN);
        await client.page.getByLabel(/destino/i).fill(DESTINATION);
        await client.page.getByLabel(/descripci[oó]n/i).fill(CARGO_DESCRIPTION);
        await client.page.getByRole('button', { name: /enviar|solicitar|publicar/i }).click();
        await expect(client.page.getByText(CARGO_DESCRIPTION).first()).toBeVisible();
      });
    } finally {
      await client.context.close();
    }

    const logistics = await openSession(browser, logisticsCreds as Credentials);
    try {
      await test.step('logistics sees the in-app notification', async () => {
        await openInbox(logistics.page);
        const item = logistics.page.getByRole('link', { name: /carga|solicitud/i }).first();
        await expect(item).toBeVisible();
        const href = await item.getAttribute('href');
        expect(href).toMatch(/^\/logistica\/cargas\/[^/]+/);
        loadPath = href ?? '';
      });
    } finally {
      await logistics.context.close();
    }
  });

  test('logistics quotes, client accepts and logistics publishes the load', async ({ browser }) => {
    expect(loadPath, 'load path captured in the previous test').not.toBe('');

    const logistics = await openSession(browser, logisticsCreds as Credentials);
    try {
      await test.step('logistics sends a quote', async () => {
        await logistics.page.goto(loadPath);
        await logistics.page.getByLabel(/tarifa|precio|cotizaci[oó]n/i).first().fill('12000');
        await logistics.page.getByRole('button', { name: /enviar cotizaci[oó]n|cotizar/i }).click();
        await expect(logistics.page.getByText(/cotizaci[oó]n enviada|cotizada/i).first()).toBeVisible();
      });
    } finally {
      await logistics.context.close();
    }

    const client = await openSession(browser, clientCreds as Credentials);
    try {
      await test.step('client accepts the quote', async () => {
        await client.page.goto('/cliente/cargas');
        await client.page.getByText(CARGO_DESCRIPTION).first().click();
        await client.page.getByRole('button', { name: /aceptar/i }).click();
        await expect(client.page.getByText(/aceptada|confirmada/i).first()).toBeVisible();
      });
    } finally {
      await client.context.close();
    }

    const logisticsAgain = await openSession(browser, logisticsCreds as Credentials);
    try {
      await test.step('logistics is notified and publishes the load', async () => {
        await openInbox(logisticsAgain.page);
        await expect(
          logisticsAgain.page.getByText(/cotizaci[oó]n.*aceptada|aceptó/i).first(),
        ).toBeVisible();
        await logisticsAgain.page.goto(loadPath);
        await logisticsAgain.page.getByRole('button', { name: /publicar/i }).click();
        await expect(logisticsAgain.page.getByText(/publicada/i).first()).toBeVisible();
      });
    } finally {
      await logisticsAgain.context.close();
    }
  });

  test('carrier offers, negotiates and is hired', async ({ browser }) => {
    expect(loadPath).not.toBe('');

    const carrier = await openSession(browser, carrierCreds as Credentials);
    try {
      await test.step('carrier sends an offer', async () => {
        await carrier.page.goto('/transportista/cargas');
        await carrier.page.getByText(CARGO_DESCRIPTION).first().click();
        await carrier.page.getByLabel(/oferta|tarifa|precio/i).first().fill('9000');
        await carrier.page.getByRole('button', { name: /ofertar|enviar oferta/i }).click();
        await expect(carrier.page.getByText(/oferta enviada/i).first()).toBeVisible();
      });

      await test.step('carrier never sees the client private rate', async () => {
        await expect(carrier.page.getByText('12000')).toHaveCount(0);
        await expect(carrier.page.getByText(/12,000/)).toHaveCount(0);
      });
    } finally {
      await carrier.context.close();
    }

    const logistics = await openSession(browser, logisticsCreds as Credentials);
    try {
      await test.step('logistics is notified of the offer and negotiates', async () => {
        await openInbox(logistics.page);
        await expect(logistics.page.getByText(/oferta/i).first()).toBeVisible();
        await logistics.page.goto(loadPath);
        await logistics.page.getByRole('button', { name: /contraoferta|negociar/i }).click();
        await logistics.page.getByLabel(/contraoferta|monto|precio/i).first().fill('8500');
        await logistics.page.getByRole('button', { name: /enviar/i }).click();
      });
    } finally {
      await logistics.context.close();
    }

    const carrierAgain = await openSession(browser, carrierCreds as Credentials);
    try {
      await test.step('carrier accepts the counter-offer', async () => {
        await carrierAgain.page.goto('/transportista/ofertas');
        await carrierAgain.page.getByRole('button', { name: /aceptar/i }).first().click();
        await expect(carrierAgain.page.getByText(/aceptada|aceptado/i).first()).toBeVisible();
      });
    } finally {
      await carrierAgain.context.close();
    }

    const logisticsHire = await openSession(browser, logisticsCreds as Credentials);
    try {
      await test.step('logistics hires the carrier', async () => {
        await logisticsHire.page.goto(loadPath);
        await logisticsHire.page.getByRole('button', { name: /contratar/i }).click();
        await expect(logisticsHire.page.getByText(/contratad[oa]/i).first()).toBeVisible();
      });
    } finally {
      await logisticsHire.context.close();
    }
  });

  test('assignment, tracking, evidence and margin', async ({ browser }) => {
    expect(loadPath).not.toBe('');

    const carrier = await openSession(browser, carrierCreds as Credentials);
    try {
      await test.step('carrier sees the trip confirmed and moves it forward', async () => {
        await carrier.page.goto('/transportista/viajes');
        await expect(carrier.page.getByText(CARGO_DESCRIPTION).first()).toBeVisible();
        await carrier.page.getByText(CARGO_DESCRIPTION).first().click();
        await carrier.page.getByRole('button', { name: /iniciar|en camino|recolecci[oó]n/i }).first().click();
      });

      await test.step('carrier uploads delivery evidence', async () => {
        const upload = carrier.page.locator('input[type="file"]').first();
        await upload.setInputFiles({
          name: 'evidencia.png',
          mimeType: 'image/png',
          buffer: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
            'base64',
          ),
        });
        await carrier.page.getByRole('button', { name: /entregar|subir evidencia|enviar/i }).first().click();
      });
    } finally {
      await carrier.context.close();
    }

    const logistics = await openSession(browser, logisticsCreds as Credentials);
    try {
      await test.step('logistics sees tracking and the margin', async () => {
        await logistics.page.goto('/logistica/viajes');
        await expect(logistics.page.getByText(CARGO_DESCRIPTION).first()).toBeVisible();
        await logistics.page.goto(loadPath);
        await expect(logistics.page.getByText(/margen/i).first()).toBeVisible();
      });
    } finally {
      await logistics.context.close();
    }
  });

  test('employee without permission sees neither notifications nor financial data', async ({
    browser,
  }) => {
    expect(loadPath).not.toBe('');

    const employee = await openSession(browser, employeeCreds as Credentials);
    try {
      await test.step('inbox does not list the load notifications', async () => {
        await openInbox(employee.page);
        await expect(employee.page.getByText(CARGO_DESCRIPTION)).toHaveCount(0);
        await expect(employee.page.getByRole('link', { name: /carga|solicitud|oferta/i })).toHaveCount(0);
      });

      await test.step('load detail hides rates and margin', async () => {
        await employee.page.goto(loadPath);
        await expect(employee.page.getByText(/margen/i)).toHaveCount(0);
        await expect(employee.page.getByText('12000')).toHaveCount(0);
        await expect(employee.page.getByText(/12,000/)).toHaveCount(0);
        await expect(employee.page.getByText('9000')).toHaveCount(0);
        await expect(employee.page.getByText(/9,000/)).toHaveCount(0);
      });
    } finally {
      await employee.context.close();
    }
  });
});
