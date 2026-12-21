import { expect, test, type Page } from "@playwright/test";

/**
 * E2E: control transfer of a client company.
 *
 * Flow:
 *  1. A legal representative (no session, unrelated to the previous admin's email)
 *     submits a transfer request with identity and power-of-attorney documents.
 *  2. A platform Admin reviews the request, verifies it and approves it with a
 *     textual confirmation.
 *  3. The company keeps its data (name, RFC) after the transfer.
 *
 * Credentials come from environment variables so no secrets live in the repo.
 * The spec skips itself when the environment is not configured.
 */

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "";
const COMPANY_RFC = process.env.E2E_TRANSFER_COMPANY_RFC ?? "";
const COMPANY_NAME = process.env.E2E_TRANSFER_COMPANY_NAME ?? "";

const configured = Boolean(ADMIN_EMAIL && ADMIN_PASSWORD && COMPANY_RFC && COMPANY_NAME);

const runId = Date.now().toString(36);
const representative = {
  name: `Representante Legal ${runId}`,
  email: `representante+${runId}@example.com`,
  phone: "8112345678",
};

function pdfFile(name: string) {
  return {
    name,
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n"),
  };
}

async function signInAsAdmin(page: Page) {
  await page.goto("/login");
  await page.getByLabel(/correo/i).fill(ADMIN_EMAIL);
  await page.getByLabel(/contraseña/i).fill(ADMIN_PASSWORD);
  await page.getByRole("button", { name: /iniciar sesión|entrar/i }).click();
  await page.waitForURL(/\/admin/);
}

test.describe("Transferencia de control de la empresa cliente", () => {
  test.skip(!configured, "Faltan variables E2E_ADMIN_* y E2E_TRANSFER_COMPANY_*");

  test.describe.configure({ mode: "serial" });

  test("el representante legal solicita la transferencia sin sesión", async ({ page }) => {
    await page.goto("/recuperar-empresa");

    await page.getByLabel(/rfc/i).fill(COMPANY_RFC);
    await page.getByLabel(/nombre del representante/i).fill(representative.name);
    await page.getByLabel(/correo/i).fill(representative.email);
    await page.getByLabel(/tel[eé]fono/i).fill(representative.phone);

    await page.getByLabel(/identificaci[oó]n/i).setInputFiles(pdfFile("identificacion.pdf"));
    await page.getByLabel(/poder|representaci[oó]n/i).setInputFiles(pdfFile("poder-notarial.pdf"));

    await page.getByRole("button", { name: /enviar solicitud/i }).click();

    await expect(page.getByText(/solicitud (enviada|recibida)/i)).toBeVisible();
  });

  test("un Admin de plataforma verifica y aprueba la solicitud", async ({ page }) => {
    await signInAsAdmin(page);
    await page.goto("/admin/transferencias");

    const row = page.getByRole("row", { name: new RegExp(representative.name) });
    await expect(row).toBeVisible();
    await row.getByRole("link", { name: /revisar|ver/i }).click();

    // Identity and power of attorney are available for comparison.
    await expect(page.getByText(/identificaci[oó]n/i).first()).toBeVisible();
    await expect(page.getByText(/poder|representaci[oó]n/i).first()).toBeVisible();

    await page.getByRole("button", { name: /marcar como verificada|verificar/i }).click();
    await expect(page.getByText(/verificada/i).first()).toBeVisible();

    // Approval requires an explicit textual confirmation.
    const approve = page.getByRole("button", { name: /aprobar/i });
    await page.getByLabel(/escribe .* para confirmar|confirmaci[oó]n/i).fill("APROBAR");
    await approve.click();

    await expect(page.getByText(/aprobada/i).first()).toBeVisible();
  });

  test("la empresa conserva sus datos tras la transferencia", async ({ page }) => {
    await signInAsAdmin(page);
    await page.goto("/admin/transferencias");

    // The request leaves the pending queue once approved.
    await expect(
      page.getByRole("row", { name: new RegExp(`${representative.name}.*pendiente`, "i") }),
    ).toHaveCount(0);

    // The company record is unchanged: same name and RFC.
    await page.goto("/admin/transferencias?estado=approved");
    const row = page.getByRole("row", { name: new RegExp(representative.name) });
    await expect(row).toBeVisible();
    await expect(row.getByText(COMPANY_NAME)).toBeVisible();
    await expect(row.getByText(COMPANY_RFC)).toBeVisible();
  });
});