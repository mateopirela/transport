import { expect, test, type Browser, type Page } from "@playwright/test";

import { seedClientTeam, type ClientTeamSeed } from "../support/seed";

const EMPLOYEE_PASSWORD = "Empleado-Prueba-2027!";

async function login(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel(/correo/i).fill(email);
  await page.getByLabel(/contraseña/i).fill(password);
  await page.getByRole("button", { name: /iniciar sesión|entrar/i }).click();
}

async function newEmployeeContext(browser: Browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  return { context, page };
}

test.describe.serial("Equipo del cliente", () => {
  let seed: ClientTeamSeed;
  let employeeEmail: string;
  let inviteLink: string;

  test.beforeAll(async () => {
    seed = await seedClientTeam();
    employeeEmail = `empleado.${Date.now()}@example.com`;
  });

  test("el administrador invita a un empleado con permisos limitados", async ({ page }) => {
    await login(page, seed.admin.email, seed.admin.password);
    await page.goto("/cliente/equipo");

    await expect(page.getByRole("heading", { name: /equipo/i })).toBeVisible();
    await page.getByRole("button", { name: /invitar empleado/i }).click();

    await page.getByLabel(/correo/i).fill(employeeEmail);
    // Preset de solo lectura: sin publicar cargas ni administrar el equipo.
    await page.getByRole("button", { name: /solo lectura/i }).click();
    await page.getByRole("button", { name: /(crear|generar|enviar) invitaci[oó]n/i }).click();

    const linkField = page.getByLabel(/enlace (privado|de invitaci[oó]n)/i);
    await expect(linkField).toBeVisible();
    inviteLink = await linkField.inputValue();
    expect(inviteLink).toMatch(/\/invitacion\/[^/\s]+/);

    await expect(page.getByText(employeeEmail)).toBeVisible();
    await expect(page.getByText(/pendiente/i).first()).toBeVisible();
  });

  test("el empleado canjea la invitación con solo correo y contraseña", async ({ browser }) => {
    const { context, page } = await newEmployeeContext(browser);
    try {
      await page.goto(inviteLink);

      await expect(page.getByText(seed.company.name)).toBeVisible();
      await expect(page.getByLabel(/correo/i)).toBeVisible();
      await expect(page.getByLabel(/contraseña/i).first()).toBeVisible();
      // Solo correo y contraseña: no se piden datos de la empresa.
      await expect(page.getByLabel(/raz[oó]n social|rfc/i)).toHaveCount(0);

      await page.getByLabel(/correo/i).fill(employeeEmail);
      await page.getByLabel(/contraseña/i).first().fill(EMPLOYEE_PASSWORD);
      const confirm = page.getByLabel(/confirmar contraseña/i);
      if (await confirm.count()) {
        await confirm.fill(EMPLOYEE_PASSWORD);
      }
      await page.getByRole("button", { name: /(crear cuenta|aceptar|continuar|canjear)/i }).click();

      await page.waitForURL(/\/cliente(\/|$)/);
    } finally {
      await context.close();
    }
  });

  test("el empleado entra con permisos limitados", async ({ browser }) => {
    const { context, page } = await newEmployeeContext(browser);
    try {
      await login(page, employeeEmail, EMPLOYEE_PASSWORD);
      await page.waitForURL(/\/cliente(\/|$)/);

      // Sin manage_team: no aparece la pestaña Equipo ni se puede abrir.
      await expect(page.getByRole("link", { name: /^equipo$/i })).toHaveCount(0);
      await page.goto("/cliente/equipo");
      await expect(page).not.toHaveURL(/\/cliente\/equipo$/);

      // Sin publish_loads: no puede publicar cargas.
      await page.goto("/cliente/cargas/nueva");
      await expect(page).not.toHaveURL(/\/cliente\/cargas\/nueva$/);

      // La cuenta propia sí está disponible.
      await page.goto("/cliente/cuenta");
      await expect(page.getByText(/contraseña/i).first()).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test("al desactivarlo, el empleado pierde el acceso", async ({ browser, page }) => {
    const { context, page: employeePage } = await newEmployeeContext(browser);
    try {
      await login(employeePage, employeeEmail, EMPLOYEE_PASSWORD);
      await employeePage.waitForURL(/\/cliente(\/|$)/);

      await login(page, seed.admin.email, seed.admin.password);
      await page.goto("/cliente/equipo");
      await page.getByRole("link", { name: new RegExp(employeeEmail, "i") }).click();

      await page.getByRole("button", { name: /desactivar/i }).click();
      await page.getByRole("button", { name: /confirmar|s[ií], desactivar/i }).click();
      await expect(page.getByText(/desactivado/i).first()).toBeVisible();

      // La sesión existente del empleado ya no puede usar el portal.
      await employeePage.goto("/cliente");
      await expect(employeePage).not.toHaveURL(/\/cliente\/?$/);

      // Y tampoco puede volver a entrar.
      await employeePage.context().clearCookies();
      await login(employeePage, employeeEmail, EMPLOYEE_PASSWORD);
      await employeePage.goto("/cliente");
      await expect(employeePage).not.toHaveURL(/\/cliente\/?$/);
    } finally {
      await context.close();
    }
  });

  test("queda historial de la invitación y la desactivación", async ({ page }) => {
    await login(page, seed.admin.email, seed.admin.password);
    await page.goto("/cliente/equipo/actividad");

    await expect(page.getByRole("heading", { name: /historial|actividad/i })).toBeVisible();
    await expect(page.getByText(/invit/i).first()).toBeVisible();
    await expect(page.getByText(/desactiv/i).first()).toBeVisible();
    await expect(page.getByText(employeeEmail).first()).toBeVisible();
  });
});