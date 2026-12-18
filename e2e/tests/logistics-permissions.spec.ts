import { expect, test, type Page } from '@playwright/test';

/**
 * E2E: logistics permissions (Finanzas / Equipo are owner-only; other tabs
 * require an explicit grant).
 *
 * Requires seeded users, provided through environment variables:
 * - E2E_LOGISTICS_OWNER_EMAIL / E2E_LOGISTICS_OWNER_PASSWORD
 * - E2E_LOGISTICS_EMPLOYEE_EMAIL / E2E_LOGISTICS_EMPLOYEE_PASSWORD
 *   (an employee of the owner's logistics company with NO permissions granted)
 *
 * When any variable is missing, the suite is skipped instead of failing.
 */

const OWNER_EMAIL = process.env.E2E_LOGISTICS_OWNER_EMAIL;
const OWNER_PASSWORD = process.env.E2E_LOGISTICS_OWNER_PASSWORD;
const EMPLOYEE_EMAIL = process.env.E2E_LOGISTICS_EMPLOYEE_EMAIL;
const EMPLOYEE_PASSWORD = process.env.E2E_LOGISTICS_EMPLOYEE_PASSWORD;

const hasCredentials = Boolean(
  OWNER_EMAIL && OWNER_PASSWORD && EMPLOYEE_EMAIL && EMPLOYEE_PASSWORD,
);

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel(/correo/i).fill(email);
  await page.getByLabel(/contraseña/i).fill(password);
  await page.getByRole('button', { name: /iniciar sesión|entrar|ingresar/i }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

async function logout(page: Page): Promise<void> {
  await page.context().clearCookies();
  await page.goto('/login');
}

/**
 * A denied route either answers 404 or redirects away from the requested path.
 * In both cases the protected content must not be rendered.
 */
async function expectDenied(page: Page, path: string): Promise<void> {
  const response = await page.goto(path);
  const status = response?.status() ?? 0;
  const pathname = new URL(page.url()).pathname;
  const redirectedAway = !pathname.startsWith(path);
  expect(status === 404 || redirectedAway, `expected ${path} to be denied`).toBe(true);
}

function employeeCard(page: Page, email: string) {
  return page
    .locator('form, section, article, li, tr')
    .filter({ hasText: email })
    .filter({ has: page.getByRole('checkbox') })
    .last();
}

async function setPermission(
  page: Page,
  employeeEmail: string,
  permissionName: RegExp,
  checked: boolean,
): Promise<void> {
  await page.goto('/logistica/equipo');
  const card = employeeCard(page, employeeEmail);
  await expect(card).toBeVisible();
  const checkbox = card.getByRole('checkbox', { name: permissionName }).first();
  await checkbox.setChecked(checked);
  await card.getByRole('button', { name: /guardar/i }).click();
  await page.waitForLoadState('networkidle');
  await page.reload();
  const reloaded = employeeCard(page, employeeEmail).getByRole('checkbox', {
    name: permissionName,
  });
  if (checked) {
    await expect(reloaded.first()).toBeChecked();
  } else {
    await expect(reloaded.first()).not.toBeChecked();
  }
}

test.describe('Logistics permissions', () => {
  test.skip(!hasCredentials, 'Logistics E2E credentials are not configured');
  test.describe.configure({ mode: 'serial' });

  test('owner sees Finanzas and Equipo in the navigation', async ({ page }) => {
    await login(page, OWNER_EMAIL!, OWNER_PASSWORD!);
    await page.goto('/logistica');

    const nav = page.getByRole('navigation');
    await expect(nav.getByRole('link', { name: /^finanzas$/i })).toBeVisible();
    await expect(nav.getByRole('link', { name: /^equipo$/i })).toBeVisible();

    await page.goto('/logistica/finanzas');
    await expect(page).toHaveURL(/\/logistica\/finanzas/);
    await page.goto('/logistica/equipo');
    await expect(page).toHaveURL(/\/logistica\/equipo/);
    await expect(page.getByText(EMPLOYEE_EMAIL!).first()).toBeVisible();
  });

  test('employee without grants does not see restricted tabs', async ({ page }) => {
    await login(page, EMPLOYEE_EMAIL!, EMPLOYEE_PASSWORD!);
    await page.goto('/logistica');

    const nav = page.getByRole('navigation');
    await expect(nav.getByRole('link', { name: /^finanzas$/i })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: /^equipo$/i })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: /^viajes$/i })).toHaveCount(0);
  });

  test('employee without grants is denied by direct URL', async ({ page }) => {
    await login(page, EMPLOYEE_EMAIL!, EMPLOYEE_PASSWORD!);

    await expectDenied(page, '/logistica/viajes');
    await expectDenied(page, '/logistica/finanzas');
    await expectDenied(page, '/logistica/equipo');
  });

  test('owner grants the viajes permission and the employee gains that tab only', async ({
    page,
  }) => {
    await login(page, OWNER_EMAIL!, OWNER_PASSWORD!);
    await setPermission(page, EMPLOYEE_EMAIL!, /viajes/i, true);
    await logout(page);

    await login(page, EMPLOYEE_EMAIL!, EMPLOYEE_PASSWORD!);
    await page.goto('/logistica');
    const nav = page.getByRole('navigation');
    await expect(nav.getByRole('link', { name: /^viajes$/i })).toBeVisible();
    await expect(nav.getByRole('link', { name: /^finanzas$/i })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: /^equipo$/i })).toHaveCount(0);

    await page.goto('/logistica/viajes');
    await expect(page).toHaveURL(/\/logistica\/viajes/);
  });

  test('Finanzas and Equipo are never reachable by an employee, even with other grants', async ({
    page,
  }) => {
    await login(page, EMPLOYEE_EMAIL!, EMPLOYEE_PASSWORD!);

    await expectDenied(page, '/logistica/finanzas');
    await expectDenied(page, '/logistica/equipo');

    const nav = page.getByRole('navigation');
    await page.goto('/logistica');
    await expect(nav.getByRole('link', { name: /^finanzas$/i })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: /^equipo$/i })).toHaveCount(0);
  });

  test('owner revokes the permission and access is lost', async ({ page }) => {
    await login(page, OWNER_EMAIL!, OWNER_PASSWORD!);
    await setPermission(page, EMPLOYEE_EMAIL!, /viajes/i, false);
    await logout(page);

    await login(page, EMPLOYEE_EMAIL!, EMPLOYEE_PASSWORD!);
    await expectDenied(page, '/logistica/viajes');
  });
});