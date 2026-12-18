import { expect, test, type Page } from "@playwright/test";

/**
 * Logistics finance flow.
 *
 * Credentials come from the environment so no secrets live in the repo. When
 * they are missing the suite skips instead of failing, so local runs without a
 * seeded database stay green. Missing values default to an empty string, which
 * is falsy and triggers the skip.
 */

const LOGISTICS_EMAIL = process.env.E2E_LOGISTICS_EMAIL ?? "";
const LOGISTICS_PASSWORD = process.env.E2E_LOGISTICS_PASSWORD ?? "";
const LOGISTICS_OTP = process.env.E2E_LOGISTICS_OTP;
const CLIENT_EMAIL = process.env.E2E_CLIENT_EMAIL ?? "";
const CLIENT_PASSWORD = process.env.E2E_CLIENT_PASSWORD ?? "";
const CARRIER_EMAIL = process.env.E2E_CARRIER_EMAIL ?? "";
const CARRIER_PASSWORD = process.env.E2E_CARRIER_PASSWORD ?? "";

const MARGIN_TEXT = /margen|utilidad|UAFIR/i;

async function login(page: Page, email: string, password: string, otp?: string) {
  await page.goto("/login");
  await page.getByLabel(/correo/i).fill(email);
  await page.getByLabel(/contraseña/i).fill(password);
  await page.getByRole("button", { name: /iniciar sesión|entrar|ingresar/i }).click();

  if (otp) {
    const otpField = page.getByLabel(/código/i);
    if (await otpField.isVisible({ timeout: 5_000 }).catch(() => false)) {
      await otpField.fill(otp);
      await page.getByRole("button", { name: /verificar|continuar|confirmar/i }).click();
    }
  }
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
}

function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

test.describe("Logística: finanzas", () => {
  test.skip(
    !LOGISTICS_EMAIL || !LOGISTICS_PASSWORD,
    "E2E_LOGISTICS_EMAIL y E2E_LOGISTICS_PASSWORD no están definidos",
  );

  test("registra un gasto, crea un presupuesto y muestra Presupuesto vs Real", async ({
    page,
  }) => {
    await login(page, LOGISTICS_EMAIL, LOGISTICS_PASSWORD, LOGISTICS_OTP);

    await page.goto("/logistica/finanzas");
    await expect(page.getByRole("heading", { name: /finanzas/i }).first()).toBeVisible();

    const suffix = Date.now().toString().slice(-6);
    const expenseNote = `Gasto e2e ${suffix}`;

    // Alta de gasto
    await page.getByRole("button", { name: /agregar gasto|nuevo gasto/i }).click();
    const expenseDialog = page.getByRole("dialog");
    await expenseDialog.getByLabel(/monto/i).fill("1500");
    const expenseNoteField = expenseDialog.getByLabel(/descripci[oó]n|nota|concepto/i);
    if (await expenseNoteField.isVisible().catch(() => false)) {
      await expenseNoteField.fill(expenseNote);
    }
    await expenseDialog.getByRole("button", { name: /guardar|registrar|agregar/i }).click();
    await expect(page.getByRole("dialog")).toBeHidden();

    // Alta de presupuesto
    await page.getByRole("button", { name: /presupuesto/i }).first().click();
    const budgetDialog = page.getByRole("dialog");
    await budgetDialog.getByLabel(/monto|presupuestado/i).first().fill("3000");
    await budgetDialog.getByRole("button", { name: /guardar|crear/i }).click();
    await expect(page.getByRole("dialog")).toBeHidden();

    // Presupuesto vs Real
    await page.goto(`/logistica/finanzas?month=${currentMonth()}`);
    const budgetSection = page.getByRole("region", { name: /presupuesto vs real/i });
    const heading = page.getByRole("heading", { name: /presupuesto vs real/i });
    await expect(budgetSection.or(heading).first()).toBeVisible();
    await expect(page.getByText(/presupuestado|presupuesto/i).first()).toBeVisible();
    await expect(page.getByText(/real/i).first()).toBeVisible();
  });

  test("la descarga de reportes responde con un archivo Excel para Logística", async ({
    page,
  }) => {
    await login(page, LOGISTICS_EMAIL, LOGISTICS_PASSWORD, LOGISTICS_OTP);

    const response = await page.request.get(
      `/logistica/finanzas/reporte?month=${currentMonth()}`,
    );
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"] ?? "").toMatch(
      /spreadsheetml|octet-stream|xlsx/i,
    );
  });
});

test.describe("Confidencialidad de márgenes: cliente", () => {
  test.skip(
    !CLIENT_EMAIL || !CLIENT_PASSWORD,
    "E2E_CLIENT_EMAIL y E2E_CLIENT_PASSWORD no están definidos",
  );

  test("el cliente no accede a finanzas ni ve márgenes", async ({ page }) => {
    await login(page, CLIENT_EMAIL, CLIENT_PASSWORD);

    await page.goto("/logistica/finanzas");
    await expect(page).not.toHaveURL(/\/logistica\/finanzas/);
    await expect(page.getByRole("heading", { name: /presupuesto vs real/i })).toHaveCount(0);

    const report = await page.request.get("/logistica/finanzas/reporte", {
      maxRedirects: 0,
    });
    expect(report.status()).not.toBe(200);

    // Las pantallas del cliente solo muestran su precio, nunca el margen interno.
    await page.goto("/cliente");
    await expect(page.getByText(MARGIN_TEXT)).toHaveCount(0);
  });
});

test.describe("Confidencialidad de márgenes: transportista", () => {
  test.skip(
    !CARRIER_EMAIL || !CARRIER_PASSWORD,
    "E2E_CARRIER_EMAIL y E2E_CARRIER_PASSWORD no están definidos",
  );

  test("el transportista no accede a finanzas ni ve márgenes", async ({ page }) => {
    await login(page, CARRIER_EMAIL, CARRIER_PASSWORD);

    await page.goto("/logistica/finanzas");
    await expect(page).not.toHaveURL(/\/logistica\/finanzas/);
    await expect(page.getByRole("heading", { name: /presupuesto vs real/i })).toHaveCount(0);

    const report = await page.request.get("/logistica/finanzas/reporte", {
      maxRedirects: 0,
    });
    expect(report.status()).not.toBe(200);

    await page.goto("/transportista");
    await expect(page.getByText(MARGIN_TEXT)).toHaveCount(0);
  });
});
