import { expect, test, type Locator, type Page } from '@playwright/test';
import { carrierWebCopy, uiCopy } from '@transport/shared';

import {
  acceptOffer,
  deskClient,
  findTrip,
  loadWithCarriers,
  makeOffer,
  signInAs,
} from '../support/actors';
import { ids } from '../support/demo';
import { createClientEmployee } from '../support/employees';
import { waitForEmailCode } from '../support/mailpit';
import { signInOnWeb, waitForHydration } from '../support/web';

// Throwaway: before and after pictures of Y1, Y2 and Y4 with made-up demo data.
const phase = process.env.PHASE ?? 'despues';
const after = phase === 'despues';
const dir = `captures/${phase}`;

async function shot(page: Page, name: string, target?: Locator, full = false): Promise<void> {
  for (const [tag, width, height] of [
    ['pc', 1280, 860],
    ['cel', 390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(400);
    if (target) {
      await target.evaluate((node) => node.scrollIntoView({ block: 'center' }));
      await page.waitForTimeout(200);
    }
    await page.screenshot({ path: `${dir}/${name}-${tag}.png`, animations: 'disabled' });
    if (full) {
      await page.screenshot({
        path: `${dir}/${name}-${tag}-full.png`,
        animations: 'disabled',
        fullPage: true,
      });
    }
    // Nothing may be wider than the screen.
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect.soft(wide, `${name} ${tag} overflows`).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 1280, height: 860 });
}

test('Y1 finance', async ({ page, browser }) => {
  await signInOnWeb(page, 'logistica');
  await page.goto('/logistica/finanzas');
  await shot(page, 'y1-finanzas', undefined, true);
  if (after) {
    await shot(page, 'y1-saldos', page.getByRole('heading', { name: 'Saldo por cliente' }));
    await shot(
      page,
      'y1-saldos-transportista',
      page.getByRole('heading', { name: 'Saldo por transportista' }),
    );
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByText('Descargar para Google Sheets (CSV)', { exact: true }).click();
    await shot(page, 'y1-csv');
    const file = await page.request.get('/logistica/finanzas/exportar?tabla=saldos');
    expect(file.status()).toBe(200);
    const text = await file.text();
    console.log(text);
    const rows = text
      .replace(/^\uFEFF/u, '')
      .trim()
      .split('\r\n');
    await page.setContent(
      `<meta charset="utf-8"><style>body{font:14px Arial;margin:24px}td{border:1px solid #ccc;padding:6px 10px}</style><table>${rows
        .map(
          (r) =>
            `<tr>${r
              .split(',')
              .map((f) => `<td>${f}</td>`)
              .join('')}</tr>`,
        )
        .join('')}</table>`,
    );
  }
  await page.goto('/logistica/finanzas?vista=rentabilidad');
  await shot(page, 'y1-rentabilidad');
  const sofia = await browser.newPage();
  await signInOnWeb(sofia, 'sofia');
  await sofia.goto('/logistica/finanzas/exportar?tabla=saldos');
  await expect(sofia).toHaveURL(/\/cliente$/u);
  await sofia.close();
});

test('Y2 own email', async ({ page, browser }) => {
  const run = Date.now();
  const old = `mariana.${run}@demo.test`;
  const next = `mariana.nueva.${run}@demo.test`;
  const password = 'Prueba1234';
  await createClientEmployee(await signInAs('luis'), {
    fullName: 'Mariana Ortiz Peña',
    email: old,
    password,
    permissions: ['loads.view'],
  });
  await signInOnWeb(page, { email: old, password });
  const menu = page.getByRole('button', { name: uiCopy.account });
  await waitForHydration(menu);
  await menu.click();
  await shot(page, 'y2-menu');
  if (!after) return;
  await page.goto('/cliente/cuenta');
  await shot(page, 'y2-cuenta');
  const field = page.getByLabel('Correo nuevo');
  await waitForHydration(field);
  await field.fill('mariana@');
  await page.getByRole('button', { name: 'Cambiar correo' }).click();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveValue('mariana@');
  await shot(page, 'y2-rechazado');
  await field.fill(next);
  await page.getByRole('button', { name: 'Cambiar correo' }).click();
  await expect(page.getByTestId('email-change-pending')).toBeVisible();
  await page.getByText('¿El mensaje trae un código?').click();
  await shot(page, 'y2-pendiente', undefined, true);
  const mail = await waitForEmailCode(next, 'Confirma el cambio de correo');
  const phone = await browser.newPage();
  await phone.setContent(mail.html);
  await shot(phone, 'y2-mensaje');
  await phone.goto(/\/confirmar-correo\?token_hash=[\w-]+/u.exec(mail.html)?.[0] ?? '');
  await shot(phone, 'y2-enlace');
  await phone.getByRole('button', { name: 'Confirmar el cambio' }).click();
  await expect(phone.getByText('Confirmaste este correo.')).toBeVisible();
  await shot(phone, 'y2-enlace-mitad');
  await phone.close();
  const { code } = await waitForEmailCode(old, 'Confirma el cambio de correo');
  const codeField = page.getByLabel(`Código del mensaje a ${old}`);
  await codeField.fill(code);
  await page
    .locator('form')
    .filter({ has: codeField })
    .getByRole('button', { name: 'Confirmar código' })
    .click();
  await expect(page.getByText('Tu correo cambió.')).toBeVisible();
  await shot(page, 'y2-listo');
  // What the Gerente sees of the coordinators stays.
  const jorge = await browser.newPage();
  await signInOnWeb(jorge, 'jorge');
  await jorge.goto('/transportista/flota/coordinadores');
  await expect(jorge.locator('main')).toContainText('Andrea Cavazos');
  await shot(jorge, 'y2-gerente');
  await jorge.close();
});

test('Y4 unit on assign', async ({ page }) => {
  const jorge = await signInAs('jorge');
  const loadId = await loadWithCarriers(await signInAs('sofia'), {
    unitType: 'dry_van',
    weightKg: 20000,
    truck: {
      truckType: 'fifth_wheel',
      bodyType: 'dry_van',
      bodyLengthFt: 53,
      doubleTrailer: false,
    },
  });
  const offerId = await makeOffer(await signInAs('andrea'), { loadId, amountCents: 2_400_000 });
  await acceptOffer(await deskClient(), offerId);
  const tripId = (await findTrip(jorge, { loadId })).id;
  await signInOnWeb(page, 'jorge');
  await page.goto(`/transportista/viajes/${tripId}`);
  const c = carrierWebCopy.trips.assign;
  const unit = page.getByLabel(c.unit);
  await waitForHydration(unit);
  console.log(await unit.locator('option').allTextContents());
  await page.getByLabel(c.operator).selectOption(ids.pedroOperator);
  await unit.selectOption(ids.torton);
  await shot(page, 'y4-no-cumple', unit);
  await unit.selectOption(ids.dryVan);
  await shot(page, 'y4-si-cumple', unit);
});
