import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const env = {
  supabaseUrl: process.env.E2E_SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321',
  anonKey: process.env.E2E_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
  managerEmail: process.env.E2E_MANAGER_EMAIL ?? '',
  managerPassword: process.env.E2E_MANAGER_PASSWORD ?? '',
  operatorEmail: process.env.E2E_OPERATOR_EMAIL ?? '',
  operatorPassword: process.env.E2E_OPERATOR_PASSWORD ?? '',
  tripId: process.env.E2E_SETTLEMENT_TRIP_ID ?? '',
  clientComment: process.env.E2E_CLIENT_RATING_COMMENT ?? '',
};

const configured = Boolean(
  env.anonKey &&
    env.managerEmail &&
    env.managerPassword &&
    env.operatorEmail &&
    env.operatorPassword &&
    env.tripId,
);

const FUEL_EXPENSE_PESOS = '1500';
const TOLLS_EXPENSE_PESOS = '800';
const OPERATOR_PAY_PESOS = '2000';

async function loginWeb(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel(/correo|email/i).fill(email);
  await page.getByLabel(/contraseña/i).fill(password);
  await page.getByRole('button', { name: /iniciar sesión|entrar|ingresar/i }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

async function signInApi(
  request: APIRequestContext,
  email: string,
  password: string,
): Promise<string> {
  const res = await request.post(`${env.supabaseUrl}/auth/v1/token?grant_type=password`, {
    headers: { apikey: env.anonKey, 'Content-Type': 'application/json' },
    data: { email, password },
  });
  expect(res.ok()).toBeTruthy();
  const body = (await res.json()) as { access_token: string };
  return body.access_token;
}

async function rpc<T>(
  request: APIRequestContext,
  token: string,
  name: string,
  args: Record<string, unknown>,
): Promise<{ status: number; body: T }> {
  const res = await request.post(`${env.supabaseUrl}/rest/v1/rpc/${name}`, {
    headers: {
      apikey: env.anonKey,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    data: args,
  });
  const text = await res.text();
  return { status: res.status(), body: (text ? JSON.parse(text) : null) as T };
}

test.describe('trip settlement, profit and company rating', () => {
  test.skip(!configured, 'E2E settlement credentials/seed are not configured');
  test.describe.configure({ mode: 'serial' });

  test('manager records expenses, issues a settlement and sees profit in Cobranza', async ({
    page,
  }) => {
    await loginWeb(page, env.managerEmail, env.managerPassword);
    await page.goto(`/transportista/viajes/${env.tripId}`);

    const section = page.getByRole('region', { name: /liquidación y gastos/i });
    await expect(section).toBeVisible();

    // Record a fuel expense.
    await section.getByLabel(/categoría/i).selectOption('fuel');
    await section.getByLabel(/monto/i).first().fill(FUEL_EXPENSE_PESOS);
    await section.getByRole('button', { name: /agregar gasto/i }).click();
    await expect(section.getByText(/combustible/i).first()).toBeVisible();

    // Record a tolls expense.
    await section.getByLabel(/categoría/i).selectOption('tolls');
    await section.getByLabel(/monto/i).first().fill(TOLLS_EXPENSE_PESOS);
    await section.getByRole('button', { name: /agregar gasto/i }).click();
    await expect(section.getByText(/casetas/i).first()).toBeVisible();

    // Operator pay line and draft.
    await section.getByLabel(/pago al operador|pago por viaje/i).fill(OPERATOR_PAY_PESOS);
    await section.getByRole('button', { name: /guardar borrador/i }).click();
    await expect(section.getByText(/ganancia del viaje/i)).toBeVisible();

    // Issue with confirmation.
    await section.getByRole('button', { name: /emitir liquidación/i }).click();
    await page.getByRole('button', { name: /confirmar|sí, emitir|emitir/i }).last().click();
    await expect(section.getByText(/pendiente de pago/i)).toBeVisible();

    // Profit appears in Cobranza.
    await page.goto('/transportista/cobranza');
    const profit = page.getByRole('region', { name: /ganancias por viaje/i });
    await expect(profit).toBeVisible();
    await expect(profit.getByText(/ingresos/i).first()).toBeVisible();
    await expect(profit.getByText(/gastos/i).first()).toBeVisible();
    await expect(profit.getByText(/ganancia/i).first()).toBeVisible();
    await expect(profit.getByRole('row').nth(1)).toBeVisible();
  });

  test('manager can mark the settlement as paid and cannot go back', async ({ page }) => {
    await loginWeb(page, env.managerEmail, env.managerPassword);
    await page.goto(`/transportista/viajes/${env.tripId}`);

    const section = page.getByRole('region', { name: /liquidación y gastos/i });
    await section.getByRole('button', { name: /marcar pagada/i }).click();
    await page.getByRole('button', { name: /confirmar|sí|marcar pagada/i }).last().click();

    await expect(section.getByText(/pagada/i).first()).toBeVisible();
    await expect(section.getByRole('button', { name: /emitir liquidación/i })).toHaveCount(0);
    await expect(section.getByRole('button', { name: /marcar pagada/i })).toHaveCount(0);
  });

  test('operator sees only their payout, never income or margin', async ({ request }) => {
    const token = await signInApi(request, env.operatorEmail, env.operatorPassword);

    const res = await rpc<Record<string, unknown> | Record<string, unknown>[] | null>(
      request,
      token,
      'operator_trip_settlement',
      { p_trip_id: env.tripId },
    );
    expect(res.status).toBe(200);
    expect(res.body).not.toBeNull();

    const row = Array.isArray(res.body) ? res.body[0] : res.body;
    expect(row).toBeTruthy();
    const serialized = JSON.stringify(row);
    expect(serialized).toContain('operator_pay_cents');
    expect(serialized).not.toMatch(/income/i);
    expect(serialized).not.toMatch(/margin/i);
    expect(serialized).not.toMatch(/expenses/i);

    // The operator has no direct access to the underlying tables.
    for (const table of ['trip_settlements', 'trip_settlement_lines', 'trip_expenses']) {
      const direct = await request.get(`${env.supabaseUrl}/rest/v1/${table}?select=*`, {
        headers: { apikey: env.anonKey, Authorization: `Bearer ${token}` },
      });
      if (direct.ok()) {
        expect(await direct.json()).toEqual([]);
      } else {
        expect([401, 403]).toContain(direct.status());
      }
    }
  });

  test('a client rating shows up in the company rating', async ({ page, request }) => {
    const token = await signInApi(request, env.managerEmail, env.managerPassword);
    const summary = await rpc<
      { average?: number; count?: number }[] | { average?: number; count?: number } | null
    >(request, token, 'carrier_company_rating_summary', {});
    expect(summary.status).toBe(200);
    const row = Array.isArray(summary.body) ? summary.body[0] : summary.body;
    expect(Number(row?.count ?? 0)).toBeGreaterThan(0);

    await loginWeb(page, env.managerEmail, env.managerPassword);
    await page.goto('/transportista/evaluaciones');
    await expect(page.getByText(/calificación de tu empresa/i)).toBeVisible();
    await expect(page.getByText(/comentarios de clientes/i)).toBeVisible();
    if (env.clientComment) {
      await expect(page.getByText(env.clientComment)).toBeVisible();
    }

    // Dashboard tile links to the ratings page.
    await page.goto('/transportista');
    const tile = page.getByRole('link', { name: /calificación/i }).first();
    await expect(tile).toBeVisible();
    await tile.click();
    await expect(page).toHaveURL(/\/transportista\/evaluaciones/);
  });
});
