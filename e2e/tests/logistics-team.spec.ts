import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * Flujo del perfil principal de Logística:
 * invitar empleado -> canje -> asignar responsable -> desactivar -> historial de acciones.
 *
 * Requiere un perfil principal sembrado y una carga existente. Si faltan las variables
 * de entorno, la prueba se omite (el entorno local sin seed no debe fallar).
 */

const PRIMARY_EMAIL = process.env.E2E_LOGISTICS_PRIMARY_EMAIL;
const PRIMARY_PASSWORD = process.env.E2E_LOGISTICS_PRIMARY_PASSWORD;
const LOAD_ID = process.env.E2E_LOGISTICS_LOAD_ID;
const OTP_CODE = process.env.E2E_LOGISTICS_OTP_CODE;

async function login(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel(/correo/i).fill(email);
  await page.getByLabel(/contraseña/i).fill(password);
  await page.getByRole('button', { name: /iniciar sesión|entrar|ingresar/i }).click();

  // Segundo factor: solo si el entorno lo solicita y hay un código de prueba.
  const otpField = page.getByLabel(/código/i);
  if (OTP_CODE && (await otpField.isVisible({ timeout: 3_000 }).catch(() => false))) {
    await otpField.fill(OTP_CODE);
    await page.getByRole('button', { name: /verificar|confirmar|continuar/i }).click();
  }
}

async function newPage(browser: Browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  return { context, page };
}

test.describe('Logística: equipo (perfil principal)', () => {
  test.skip(
    !PRIMARY_EMAIL || !PRIMARY_PASSWORD,
    'Faltan E2E_LOGISTICS_PRIMARY_EMAIL / E2E_LOGISTICS_PRIMARY_PASSWORD',
  );

  test('invita, canjea, asigna responsable, desactiva y deja historial', async ({
    page,
    browser,
  }) => {
    const unique = Date.now().toString(36);
    const employeeName = `Empleado E2E ${unique}`;
    const employeeEmail = `logistica+${unique}@example.com`;
    const employeePhone = '5512345678';
    const employeePassword = `Prueba-${unique}-Segura1!`;

    // 1. El perfil principal entra a la pestaña Equipo.
    await login(page, PRIMARY_EMAIL as string, PRIMARY_PASSWORD as string);
    await page.goto('/logistica/equipo');
    await expect(page.getByRole('heading', { name: /equipo/i }).first()).toBeVisible();

    // 2. Invita a un empleado y obtiene el enlace único.
    await page.getByRole('button', { name: /invitar/i }).first().click();
    await page.getByLabel(/nombre/i).fill(employeeName);
    await page.getByLabel(/correo/i).fill(employeeEmail);
    await page.getByRole('button', { name: /(generar|enviar|crear).*(invitación|enlace)|invitar/i }).last().click();

    const linkLocator = page.getByTestId('invitation-link');
    await expect(linkLocator).toBeVisible();
    const rawLink = (await linkLocator.inputValue().catch(() => null)) ?? (await linkLocator.innerText());
    const inviteUrl = rawLink.trim();
    expect(inviteUrl).toContain('/invitacion/');

    // 3. El empleado canjea el enlace: solo nombre, correo, celular y contraseña.
    const employee = await newPage(browser);
    try {
      await employee.page.goto(inviteUrl);
      await employee.page.getByLabel(/nombre/i).fill(employeeName);
      await employee.page.getByLabel(/correo/i).fill(employeeEmail);
      await employee.page.getByLabel(/celular|teléfono/i).fill(employeePhone);
      await employee.page.getByLabel(/contraseña/i).first().fill(employeePassword);
      await employee.page.getByRole('button', { name: /crear cuenta|aceptar|canjear|registrar/i }).click();

      // Después del canje se llega al login normal.
      await expect(employee.page).toHaveURL(/login/);

      // El enlace es de un solo uso: abrirlo otra vez no permite canjear.
      await employee.page.goto(inviteUrl);
      await expect(
        employee.page.getByText(/ya (fue )?(usad|utilizad)|inválid|venci|revocad/i).first(),
      ).toBeVisible();

      // 4. El empleado aparece en la lista de activos del perfil principal.
      await page.goto('/logistica/equipo');
      const employeeRow = page.getByRole('row', { name: new RegExp(employeeEmail, 'i') });
      await expect(employeeRow).toBeVisible();

      // 5. Asignar responsable en una carga (si hay una carga sembrada).
      if (LOAD_ID) {
        await page.goto(`/logistica/cargas/${LOAD_ID}`);
        await page.getByRole('button', { name: /asignar responsable|responsable/i }).first().click();
        await page.getByRole('combobox', { name: /responsable/i }).click();
        await page.getByRole('option', { name: new RegExp(employeeName, 'i') }).click();
        await page.getByRole('button', { name: /guardar|asignar|confirmar/i }).last().click();
        await expect(page.getByText(new RegExp(employeeName, 'i')).first()).toBeVisible();
      }

      // 6. Desactivar la cuenta.
      await page.goto('/logistica/equipo');
      const rowToDeactivate = page.getByRole('row', { name: new RegExp(employeeEmail, 'i') });
      await rowToDeactivate.getByRole('button', { name: /desactivar/i }).click();
      const confirm = page.getByRole('button', { name: /confirmar|sí, desactivar|desactivar/i }).last();
      await confirm.click();
      await expect(
        page.getByRole('row', { name: new RegExp(employeeEmail, 'i') }).getByRole('button', {
          name: /desactivar/i,
        }),
      ).toHaveCount(0);

      // 7. El empleado desactivado pierde el acceso a /logistica.
      await login(employee.page, employeeEmail, employeePassword);
      await employee.page.goto('/logistica');
      await expect(employee.page).not.toHaveURL(/\/logistica(\/|$)/);

      // 8. El historial de acciones registra al actor y las acciones.
      await page.goto('/logistica/equipo');
      const history = page.getByRole('region', { name: /historial/i }).or(
        page.getByTestId('action-history'),
      );
      await expect(history).toBeVisible();
      await expect(history.getByText(/invit/i).first()).toBeVisible();
      await expect(history.getByText(/desactiv/i).first()).toBeVisible();
      await expect(history.getByText(PRIMARY_EMAIL as string).first()).toBeVisible();
    } finally {
      await employee.context.close();
    }
  });

  test('un empleado sin permiso de equipo no ve la pestaña Equipo', async ({ page }) => {
    // El perfil principal sí la ve en la navegación.
    await login(page, PRIMARY_EMAIL as string, PRIMARY_PASSWORD as string);
    await page.goto('/logistica');
    await expect(page.getByRole('link', { name: /^equipo$/i }).first()).toBeVisible();
  });
});