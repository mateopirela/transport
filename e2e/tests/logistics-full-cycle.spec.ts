import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

/**
 * Full logistics cycle: the client sends a load to Logistics, it is quoted and
 * negotiated, published to the carrier, contracted, assigned a truck and
 * operator, tracked via GPS, delivered with evidence, invoiced, collected and
 * the carrier paid. At each step we verify what every profile can and cannot see.
 *
 * Credentials come from the environment (seeded by e2e/support/data.ts) so no
 * secrets live in the repo. If they are missing, the suite is skipped.
 */

type ProfileKey = 'client' | 'owner' | 'manager' | 'coordinator' | 'operator' | 'carrier';

interface Credentials {
  email: string;
  password: string;
}

const ENV_PREFIX: Record<ProfileKey, string> = {
  client: 'E2E_CLIENT',
  owner: 'E2E_LOGISTICS_OWNER',
  manager: 'E2E_MANAGER',
  coordinator: 'E2E_COORDINATOR',
  operator: 'E2E_OPERATOR',
  carrier: 'E2E_CARRIER',
};

function credentialsFor(profile: ProfileKey): Credentials | null {
  const prefix = ENV_PREFIX[profile];
  const email = process.env[`${prefix}_EMAIL`];
  const password = process.env[`${prefix}_PASSWORD`];
  if (!email || !password) return null;
  return { email, password };
}

const ALL_PROFILES: ProfileKey[] = [
  'client',
  'owner',
  'manager',
  'coordinator',
  'operator',
  'carrier',
];

const missingProfiles = ALL_PROFILES.filter((profile) => credentialsFor(profile) === null);

async function loginAs(page: Page, profile: ProfileKey): Promise<void> {
  const credentials = credentialsFor(profile);
  if (!credentials) throw new Error(`Missing credentials for profile ${profile}`);
  await page.goto('/login');
  await page.getByLabel(/correo/i).fill(credentials.email);
  await page.getByLabel(/contraseña/i).fill(credentials.password);
  await page.getByRole('button', { name: /iniciar sesión|entrar|ingresar/i }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

async function openAs(browser: Browser, profile: ProfileKey): Promise<{
  context: BrowserContext;
  page: Page;
}> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await loginAs(page, profile);
  return { context, page };
}

async function withProfile(
  browser: Browser,
  profile: ProfileKey,
  run: (page: Page) => Promise<void>,
): Promise<void> {
  const { context, page } = await openAs(browser, profile);
  try {
    await run(page);
  } finally {
    await context.close();
  }
}

/** The page must show an access-denied state or redirect away from the route. */
async function expectDenied(page: Page, path: string): Promise<void> {
  const response = await page.goto(path);
  const status = response?.status() ?? 200;
  const deniedText = page.getByText(/acceso denegado|no tienes permiso|no autorizado|403/i);
  const redirected = !new URL(page.url()).pathname.startsWith(path);
  const denied = status === 403 || status === 404 || redirected || (await deniedText.count()) > 0;
  expect(denied, `Expected ${path} to be denied`).toBe(true);
}

const runId = Date.now().toString(36);
const loadReference = `E2E-CICLO-${runId}`;

test.describe.serial('Logistics full cycle', () => {
  test.skip(
    missingProfiles.length > 0,
    `Missing E2E credentials for: ${missingProfiles.join(', ')}`,
  );

  test('client sends the load to Logistics only', async ({ browser }) => {
    await withProfile(browser, 'client', async (page) => {
      await page.goto('/cliente/cargas/nueva');
      await page.getByLabel(/referencia|descripción/i).first().fill(loadReference);
      await page.getByLabel(/origen/i).first().fill('Monterrey, Nuevo León');
      await page.getByLabel(/destino/i).first().fill('Guadalajara, Jalisco');
      await page.getByRole('button', { name: /enviar a logística|solicitar cotización|crear/i }).click();
      await expect(page.getByText(loadReference).first()).toBeVisible();
    });

    // The carrier must not see the load: it is not published yet.
    await withProfile(browser, 'carrier', async (page) => {
      await page.goto('/transportista/cargas');
      await expect(page.getByText(loadReference)).toHaveCount(0);
    });
  });

  test('Logistics quotes and negotiates with the client', async ({ browser }) => {
    await withProfile(browser, 'owner', async (page) => {
      await page.goto('/logistica/cargas');
      await expect(page.getByText(loadReference).first()).toBeVisible();
      await page.getByText(loadReference).first().click();
      await page.getByLabel(/precio al cliente|cotización|monto/i).first().fill('20000');
      await page.getByRole('button', { name: /enviar cotización|cotizar/i }).click();
      await expect(page.getByText(/cotización enviada|cotizada/i).first()).toBeVisible();
    });

    await withProfile(browser, 'client', async (page) => {
      await page.goto('/cliente/cargas');
      await page.getByText(loadReference).first().click();
      await expect(page.getByText(/20,?000/).first()).toBeVisible();
      await page.getByRole('button', { name: /aceptar cotización|aceptar/i }).click();
      await expect(page.getByText(/aceptada|aprobada/i).first()).toBeVisible();
    });
  });

  test('Logistics publishes the load to carriers', async ({ browser }) => {
    await withProfile(browser, 'owner', async (page) => {
      await page.goto('/logistica/cargas');
      await page.getByText(loadReference).first().click();
      await page.getByRole('button', { name: /publicar/i }).click();
      await expect(page.getByText(/publicada/i).first()).toBeVisible();
    });

    await withProfile(browser, 'carrier', async (page) => {
      await page.goto('/transportista/cargas');
      await expect(page.getByText(loadReference).first()).toBeVisible();
    });

    // The client never sees the carrier-facing marketplace.
    await withProfile(browser, 'client', async (page) => {
      await expectDenied(page, '/transportista/cargas');
    });
  });

  test('carrier is contracted and Logistics assigns truck and operator', async ({ browser }) => {
    await withProfile(browser, 'carrier', async (page) => {
      await page.goto('/transportista/cargas');
      await page.getByText(loadReference).first().click();
      await page.getByRole('button', { name: /postular|ofertar|aceptar carga/i }).click();
      await expect(page.getByText(/postulación enviada|oferta enviada|aceptada/i).first()).toBeVisible();
    });

    await withProfile(browser, 'owner', async (page) => {
      await page.goto('/logistica/viajes');
      await page.getByText(loadReference).first().click();
      await page.getByRole('button', { name: /contratar/i }).first().click();
      await expect(page.getByText(/contratado|contratada/i).first()).toBeVisible();
      await page.getByRole('button', { name: /asignar camión|asignar unidad/i }).click();
      await page.getByRole('option').first().click();
      await page.getByRole('button', { name: /asignar operador/i }).click();
      await page.getByRole('option').first().click();
      await page.getByRole('button', { name: /confirmar|guardar/i }).click();
      await expect(page.getByText(/asignado|asignada/i).first()).toBeVisible();
    });

    // The operator now sees the trip; coordinator and manager see it in Logistics.
    await withProfile(browser, 'operator', async (page) => {
      await page.goto('/operador/viajes');
      await expect(page.getByText(loadReference).first()).toBeVisible();
    });
    for (const profile of ['manager', 'coordinator'] as const) {
      await withProfile(browser, profile, async (page) => {
        await page.goto('/logistica/viajes');
        await expect(page.getByText(loadReference).first()).toBeVisible();
      });
    }
  });

  test('operator tracks the trip with GPS and the client follows it', async ({ browser }) => {
    const { context, page } = await openAs(browser, 'operator');
    try {
      await context.grantPermissions(['geolocation']);
      await context.setGeolocation({ latitude: 25.6866, longitude: -100.3161 });
      await page.goto('/operador/viajes');
      await page.getByText(loadReference).first().click();
      await page.getByRole('button', { name: /iniciar viaje|iniciar ruta/i }).click();
      await expect(page.getByText(/en tránsito|en ruta/i).first()).toBeVisible();

      await context.setGeolocation({ latitude: 22.9, longitude: -102.5 });
      await page.getByRole('button', { name: /enviar ubicación|actualizar ubicación/i }).click();
    } finally {
      await context.close();
    }

    await withProfile(browser, 'client', async (page) => {
      await page.goto('/cliente/cargas');
      await page.getByText(loadReference).first().click();
      await expect(page.getByText(/en tránsito|en ruta/i).first()).toBeVisible();
    });

    // The operator never gets Logistics finance.
    await withProfile(browser, 'operator', async (page) => {
      await expectDenied(page, '/logistica/finanzas');
    });
  });

  test('operator delivers with evidence', async ({ browser }) => {
    await withProfile(browser, 'operator', async (page) => {
      await page.goto('/operador/viajes');
      await page.getByText(loadReference).first().click();
      await page
        .locator('input[type="file"]')
        .first()
        .setInputFiles({
          name: 'evidencia.png',
          mimeType: 'image/png',
          buffer: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
            'base64',
          ),
        });
      await page.getByRole('button', { name: /marcar entregado|confirmar entrega|entregar/i }).click();
      await expect(page.getByText(/entregado|entregada/i).first()).toBeVisible();
    });

    await withProfile(browser, 'client', async (page) => {
      await page.goto('/cliente/cargas');
      await page.getByText(loadReference).first().click();
      await expect(page.getByText(/entregado|entregada/i).first()).toBeVisible();
      await expect(page.getByText(/evidencia/i).first()).toBeVisible();
    });
  });

  test('Logistics invoices the client and registers collection', async ({ browser }) => {
    await withProfile(browser, 'owner', async (page) => {
      await page.goto('/logistica/finanzas');
      await expect(page.getByText(loadReference).first()).toBeVisible();
      await page.getByText(loadReference).first().click();
      await page.getByRole('button', { name: /facturar|emitir factura/i }).click();
      await expect(page.getByText(/facturado|facturada/i).first()).toBeVisible();

      await page.getByRole('button', { name: /registrar cobro/i }).click();
      await page.getByLabel(/monto/i).fill('20000');
      await page.getByRole('button', { name: /guardar|registrar/i }).last().click();
      await expect(page.getByText(/cobro registrado|cobrado/i).first()).toBeVisible();
    });

    await withProfile(browser, 'client', async (page) => {
      await page.goto('/cliente/cargas');
      await page.getByText(loadReference).first().click();
      await expect(page.getByText(/factura/i).first()).toBeVisible();
    });
  });

  test('Logistics pays the carrier and the balances close', async ({ browser }) => {
    await withProfile(browser, 'owner', async (page) => {
      await page.goto('/logistica/finanzas');
      await page.getByText(loadReference).first().click();
      await page.getByRole('button', { name: /registrar pago/i }).click();
      await page.getByLabel(/monto/i).fill('15000');
      await page.getByRole('button', { name: /guardar|registrar/i }).last().click();
      await expect(page.getByText(/pago registrado|pagado/i).first()).toBeVisible();
      await expect(page.getByText(/saldo pendiente/i).first()).toBeVisible();
    });

    await withProfile(browser, 'carrier', async (page) => {
      await page.goto('/transportista/viajes');
      await page.getByText(loadReference).first().click();
      await expect(page.getByText(/pagado|pago/i).first()).toBeVisible();
    });
  });

  test('each profile only sees what belongs to it at the end of the cycle', async ({ browser }) => {
    // Client and carrier have no access to Logistics internals.
    for (const profile of ['client', 'carrier'] as const) {
      await withProfile(browser, profile, async (page) => {
        await expectDenied(page, '/logistica/finanzas');
        await expectDenied(page, '/logistica/equipo');
      });
    }

    // Operator and coordinator cannot export finance data.
    for (const profile of ['operator', 'coordinator'] as const) {
      await withProfile(browser, profile, async (page) => {
        const response = await page.request.get('/logistica/finanzas/exportar?format=csv');
        expect([401, 403, 404, 307, 302]).toContain(response.status());
      });
    }

    // The owner can export both formats.
    await withProfile(browser, 'owner', async (page) => {
      const csv = await page.request.get('/logistica/finanzas/exportar?format=csv');
      expect(csv.status()).toBe(200);
      expect(csv.headers()['content-type']).toContain('text/csv');
      expect(await csv.text()).toContain(loadReference);

      const xlsx = await page.request.get('/logistica/finanzas/exportar?format=xlsx');
      expect(xlsx.status()).toBe(200);
    });

    // The manager only sees finance when granted the permission; either way the
    // outcome must be consistent between page and export.
    await withProfile(browser, 'manager', async (page) => {
      const pageResponse = await page.goto('/logistica/finanzas');
      const exportResponse = await page.request.get('/logistica/finanzas/exportar?format=csv');
      const pageAllowed = (pageResponse?.status() ?? 500) === 200 && page.url().includes('/logistica/finanzas');
      expect(exportResponse.status() === 200).toBe(pageAllowed);
    });
  });
});