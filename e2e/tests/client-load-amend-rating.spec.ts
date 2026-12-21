import { expect, test, type Page } from "@playwright/test";

import { seedClientAmendScenario, type ClientAmendScenario } from "../support/seed";

/**
 * E2E del bloque C: modificar carga según su estado y evaluar viajes completados.
 *
 * La semilla (`e2e/support/seed.ts`) crea una empresa cliente con:
 *  - un administrador con acceso completo,
 *  - una carga publicada (aún sin contratar),
 *  - una carga con cotización aceptada (contratada, sin viaje),
 *  - un viaje en curso,
 *  - un viaje completado sin evaluación.
 */

let scenario: ClientAmendScenario;

test.beforeAll(async () => {
  scenario = await seedClientAmendScenario();
});

async function signIn(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel(/correo/i).fill(email);
  await page.getByLabel(/contraseña/i).fill(password);
  await page.getByRole("button", { name: /iniciar sesión|entrar/i }).click();
  await page.waitForURL(/\/cliente/);
}

test.describe("Modificar carga según su estado", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, scenario.admin.email, scenario.admin.password);
  });

  test("una carga publicada sin contratar se edita libremente", async ({ page }) => {
    await page.goto(`/cliente/cargas/${scenario.publishedLoad.id}/editar`);

    const weight = page.getByLabel(/peso/i);
    await weight.fill("12000");
    await page.getByRole("button", { name: /guardar/i }).click();

    // Se guarda directo: vuelve al detalle y no aparece solicitud de revisión.
    await page.waitForURL(new RegExp(`/cliente/cargas/${scenario.publishedLoad.id}$`));
    await expect(page.getByText(/12[,.\s]?000/)).toBeVisible();
    await expect(page.getByText(/revisión de logística/i)).toHaveCount(0);
    await expect(page.getByText(/cambio en revisión/i)).toHaveCount(0);
  });

  test("un cambio mayor tras aceptar la cotización pasa a revisión de Logística", async ({
    page,
  }) => {
    const loadUrl = `/cliente/cargas/${scenario.quotedLoad.id}`;
    await page.goto(`${loadUrl}/editar`);

    await page.getByLabel(/peso/i).fill("30000");
    await page.getByRole("button", { name: /enviar|guardar/i }).click();

    // No se aplica directo: queda como solicitud pendiente.
    await page.waitForURL(new RegExp(`${loadUrl}$`));
    await expect(page.getByText(/revisión de logística/i).first()).toBeVisible();
    await expect(page.getByText(/cambio en revisión/i).first()).toBeVisible();

    // El valor vigente de la carga no cambia hasta que Logística apruebe.
    await expect(page.getByText(/30[,.\s]?000/)).toHaveCount(0);
  });

  test("un cambio menor tras aceptar la cotización se guarda sin revisión", async ({ page }) => {
    const loadUrl = `/cliente/cargas/${scenario.contractedMinorLoad.id}`;
    await page.goto(`${loadUrl}/editar`);

    await page
      .getByLabel(/notas|instrucciones|referencia/i)
      .first()
      .fill("Llamar al guardia al llegar");
    await page.getByRole("button", { name: /guardar/i }).click();

    await page.waitForURL(new RegExp(`${loadUrl}$`));
    await expect(page.getByText(/Llamar al guardia al llegar/)).toBeVisible();
    await expect(page.getByText(/cambio en revisión/i)).toHaveCount(0);
  });
});

test.describe("Evaluación del viaje", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, scenario.admin.email, scenario.admin.password);
  });

  test("un viaje en curso no muestra el formulario de evaluación", async ({ page }) => {
    await page.goto(`/cliente/viajes/${scenario.activeTrip.id}`);

    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByTestId("trip-rating-form")).toHaveCount(0);
    await expect(page.getByRole("radio", { name: /5 estrellas?/i })).toHaveCount(0);
  });

  test("evalúa un viaje completado una sola vez", async ({ page }) => {
    await page.goto(`/cliente/viajes/${scenario.completedTrip.id}`);

    const form = page.getByTestId("trip-rating-form");
    await expect(form).toBeVisible();

    // El envío exige elegir estrellas.
    await form.getByRole("button", { name: /enviar evaluación|evaluar/i }).click();
    await expect(page.getByText(/selecciona|elige/i).first()).toBeVisible();

    await form.getByRole("radio", { name: /4 estrellas?/i }).check({ force: true });
    await form.getByLabel(/comentario/i).fill("Entrega puntual y buen trato.");
    await form.getByRole("button", { name: /enviar evaluación|evaluar/i }).click();

    await expect(page.getByText(/gracias por tu evaluación|evaluación enviada/i)).toBeVisible();

    // Tras recargar, el formulario ya no está: una evaluación por viaje.
    await page.reload();
    await expect(page.getByTestId("trip-rating-form")).toHaveCount(0);
    await expect(page.getByText(/Entrega puntual y buen trato\./)).toBeVisible();
  });
});

test.describe("Permisos en evaluación y edición", () => {
  test("un empleado de solo lectura no puede editar cargas ni evaluar", async ({ page }) => {
    await signIn(page, scenario.readOnlyEmployee.email, scenario.readOnlyEmployee.password);

    // Sin publish_loads no entra a la edición.
    await page.goto(`/cliente/cargas/${scenario.publishedLoad.id}/editar`);
    await expect(page.getByRole("button", { name: /guardar/i })).toHaveCount(0);

    // Con review_trips ve el viaje, pero sin formulario de evaluación.
    await page.goto(`/cliente/viajes/${scenario.completedTripReadOnly.id}`);
    await expect(page.getByTestId("trip-rating-form")).toHaveCount(0);
  });
});