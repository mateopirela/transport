import { expect, test, type Page } from "@playwright/test";

const email = process.env.E2E_LOGISTICS_EMAIL;
const password = process.env.E2E_LOGISTICS_PASSWORD;

const SUGGESTED_QUESTIONS = [
  /qué camiones están en descarga/i,
  /qué viajes me recomiendas/i,
  /cómo va mi flota/i,
];

async function signInAsLogistics(page: Page) {
  await page.goto("/login");
  await page.getByLabel(/correo|email/i).fill(email ?? "");
  await page.getByLabel(/contraseña|password/i).fill(password ?? "");
  await page
    .getByRole("button", { name: /entrar|iniciar sesión|ingresar/i })
    .click();
  await page.waitForURL(/\/logistica/);
}

async function openAssistant(page: Page) {
  await page.goto("/logistica/finanzas");
  await page.getByRole("button", { name: /asistente/i }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
}

test.describe("logistics assistant", () => {
  test.skip(
    !email || !password,
    "E2E_LOGISTICS_EMAIL and E2E_LOGISTICS_PASSWORD are required",
  );

  test.beforeEach(async ({ page }) => {
    // The model must never be called from e2e: stub the route in every test.
    await page.route("**/api/asistente", async (route) => {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "assistant_not_configured" }),
      });
    });
    await signInAsLogistics(page);
  });

  test("opens the panel and shows suggested questions", async ({ page }) => {
    await openAssistant(page);

    const dialog = page.getByRole("dialog");
    for (const question of SUGGESTED_QUESTIONS) {
      await expect(dialog.getByText(question)).toBeVisible();
    }
  });

  test("shows the not available message when the assistant is not configured", async ({
    page,
  }) => {
    await openAssistant(page);

    const dialog = page.getByRole("dialog");
    await dialog.getByText(SUGGESTED_QUESTIONS[2]).click();

    await expect(dialog.getByText(/no está disponible|no disponible/i)).toBeVisible();
  });
});