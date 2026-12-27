import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  brokeredCopy,
  fleetCopy,
  loadsCopy,
  logisticsLoadsCopy,
  managerCompanyCopy,
  ratingsCopy,
  roadsCopy,
} from '@transport/shared';

import { signInAs, signInAsStaff } from '../support/actors';
import { hoursFromNow, toDateTimeLocal } from '../support/data';
import { ids } from '../support/demo';
import { fillLoadUnit, signInOnWeb, waitForHydration } from '../support/web';

// Throwaway: before and after pictures of Q1 to Q5 with the made-up demo data,
// plus the checks of a refused save and of what other roles must not see. It
// runs on main (PHASE=antes) and on the five changes together (PHASE=despues).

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
  }
  await page.setViewportSize({ width: 1280, height: 860 });
}

test('Q1 wording', async ({ page, browser }) => {
  await page.goto('/login');
  await shot(page, 'q1-acceso');
  await signInOnWeb(page, 'jorge');
  await page.goto('/transportista');
  await shot(page, 'q1-inicio', undefined, true);
  await page.goto('/transportista/cobranza');
  await shot(page, 'q1-cobranza', undefined, true);
  if (after) await expect(page.locator('main')).not.toContainText(/\bneto\b/iu);
  await page.goto('/transportista/cargas');
  await shot(page, 'q1-cargas', undefined, true);
  await page.goto(`/transportista/viajes/${ids.unloadingTrip}`);
  await shot(page, 'q1-viaje', undefined, true);
  await page.goto('/transportista/empresa');
  await shot(page, 'q1-empresa', undefined, true);
  await page.goto('/transportista/flota/coordinadores/invitar');
  await shot(page, 'q1-invitar');
  const jose = await browser.newPage();
  await signInOnWeb(jose, 'jose');
  await jose.goto(`/transportista/cargas/${ids.brokeredLoad}`);
  await shot(jose, 'q1-carga-intermediada', undefined, true);
  if (after) await expect(jose.locator('main')).not.toContainText('Publicada por Transport');
  await jose.close();
});

test('Q2 truck of an operator', async ({ page, browser }) => {
  await signInOnWeb(page, 'jorge');
  await page.goto('/transportista/empresa');
  const raul = page.locator('#operadores').getByRole('listitem').filter({ hasText: 'Raúl Méndez' });
  await shot(page, 'q2-operadores', raul);
  if (!after) return;
  const t = fleetCopy.operators.truck;
  const change = raul.getByRole('button', { name: t.change });
  await waitForHydration(change);
  await change.click();
  const dialog = page.getByRole('dialog');
  const field = dialog.locator('select');
  const value = await field.locator('option', { hasText: 'TT-01' }).first().getAttribute('value');
  await field.selectOption(value);
  await shot(page, 'q2-aviso');
  await dialog.getByRole('button', { name: t.save }).click();
  await expect(
    dialog.getByText(t.errors.notConfirmed('25AP8K · TT-01', 'Arturo Cantú')),
  ).toBeVisible();
  await shot(page, 'q2-rechazado');
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: t.save }).click();
  await expect(dialog).toHaveCount(0);
  await expect(raul).toContainText('TT-01');
  await shot(page, 'q2-guardado', raul);
  const hector = await browser.newPage();
  await signInOnWeb(hector, 'hector');
  await hector.goto(`/transportista/flota/operadores/${ids.raulOperator}`);
  await shot(hector, 'q2-coordinador');
  await expect(hector.getByRole('button', { name: t.change })).toBeVisible();
  // The operator of the other business unit is not his.
  await hector.goto(`/transportista/flota/operadores/${ids.pedroOperator}`);
  await expect(hector.getByRole('button', { name: /camión/u })).toHaveCount(0);
  await hector.close();
});

test('Q3 rating of the company', async ({ page, browser }) => {
  const c = ratingsCopy;
  await signInOnWeb(page, 'ana');
  await page.goto(`/cliente/viajes/${ids.ratedTrip}`);
  const form = page.getByTestId('rate-carrier');
  await waitForHydration(form.getByLabel(c.form.comment));
  await form.getByLabel(c.form.comment).fill('Entregaron a tiempo y avisaron en cada parada.');
  // Refused without stars: the comment stays.
  await form.getByRole('button', { name: c.form.send }).click();
  await expect(form.getByText(c.errors.chooseStars)).toBeVisible();
  await expect(form.getByLabel(c.form.comment)).toHaveValue(/Entregaron a tiempo/u);
  await form.getByRole('radio', { name: c.stars(5), exact: true }).check({ force: true });
  await shot(page, 'q3-cliente', form);
  await form.getByRole('button', { name: c.form.send }).click();
  await expect(page.getByTestId('rated-carrier')).toBeVisible();
  for (const user of ['jorge', 'andrea', 'carmen'] as const) {
    const other = await browser.newPage();
    await signInOnWeb(other, user);
    await other.goto('/transportista/evaluaciones');
    await expect(other.getByRole('heading', { level: 1 })).toBeVisible();
    await shot(other, `q3-${user}`);
    if (user !== 'jorge') await expect(other.getByText('Entregaron a tiempo')).toHaveCount(0);
    else if (after) {
      const company = other.getByTestId('company-rating');
      await expect(company).toContainText('Entregaron a tiempo');
      await expect(company).not.toContainText('Aceros');
    }
    await other.close();
  }
});

test('Q4 refused saves', async ({ page, browser }) => {
  const f = roadsCopy.admin.form;
  await signInOnWeb(page, 'admin');
  await page.goto('/admin/carreteras');
  const form = page.locator('details').filter({ hasText: f.editSegment }).first();
  await waitForHydration(form.getByLabel(f.distanceKm));
  await form.getByText(f.editSegment).click();
  const toll = form.getByLabel(f.isToll);
  const was = await toll.isChecked();
  await toll.setChecked(!was);
  await form.getByLabel(f.archived).check();
  await form.getByLabel(f.distanceKm).fill('');
  await shot(page, 'q4-carreteras-1-marcado', toll);
  await form.getByRole('button', { name: f.save }).click();
  await expect(form.getByLabel(f.distanceKm)).toHaveAttribute('aria-invalid', 'true');
  await page.waitForTimeout(500);
  await shot(page, 'q4-carreteras-2-rechazado', toll);
  console.log('Q4 roads', phase, { was, now: await toll.isChecked() });
  if (after) expect(await toll.isChecked()).toBe(!was);

  const m = managerCompanyCopy;
  const jorge = await signInAs('jorge');
  const created = await jorge.rpc('create_business_unit', { p_name: 'Temporal' });
  const web = await browser.newPage();
  await signInOnWeb(web, 'jorge');
  await web.goto('/transportista/flota/coordinadores/invitar');
  const name = web.getByLabel(m.coordinators.inviteeLabel);
  await waitForHydration(name);
  await jorge.rpc('archive_business_unit', { p_id: created.data! });
  await web.getByLabel('Temporal').check();
  await web.getByLabel('Regional Monterrey').check();
  await name.fill('Coordinador de prueba');
  await shot(web, 'q4-invitar-1-marcado');
  await web.getByRole('button', { name: m.coordinators.invite }).click();
  await web.waitForTimeout(1500);
  await shot(web, 'q4-invitar-2-rechazado');
  console.log('Q4 invite', phase, {
    regional: await web.getByLabel('Regional Monterrey').isChecked(),
    name: await name.inputValue(),
  });
  await web.close();
});

test('Q5 urgent quote', async ({ page, browser }) => {
  const lf = loadsCopy.form;
  const sofia = await signInAs('sofia');
  await signInOnWeb(page, 'sofia');
  const urgent = page.getByLabel('Cotización urgente');
  const send = async (description: string, mark: boolean): Promise<string> => {
    const at = (hours: number) => toDateTimeLocal(hoursFromNow(9 * 24 + hours));
    await page.goto('/cliente/cargas/nueva');
    const streets = page.getByRole('textbox', { name: lf.street });
    await page.locator('#field-origin').selectOption({ label: 'Monterrey, Nuevo León' });
    await streets.nth(0).fill('Av. Constitución 400, Centro');
    await page.locator('#field-destination').selectOption({ label: 'Guadalajara, Jalisco' });
    await streets.nth(1).fill('Av. Vallarta 3000, Vallarta Poniente');
    await page.getByLabel(lf.pickupStart).fill(at(0));
    await page.getByLabel(lf.pickupEnd).fill(at(6));
    await page.getByLabel(lf.deliveryStart).fill(at(24));
    await page.getByLabel(lf.deliveryEnd).fill(at(30));
    await page.getByLabel(lf.cargoType).selectOption('palletized');
    await page.getByLabel(lf.description).fill(description);
    await fillLoadUnit(page, {
      truck: 'torton',
      body: 'stake_bed',
      feet: 24,
      axles: 'any',
      declaredValue: '380000',
    });
    const submit = page.getByRole('button', { name: brokeredCopy.shipper.submit });
    if (mark) {
      await urgent.check();
      // Refused without the weight: the box stays marked.
      await submit.click();
      await expect(page.getByLabel(lf.weightKg)).toHaveAttribute('aria-invalid', 'true');
      await expect(urgent).toBeChecked();
      await shot(page, 'q5-formulario', urgent);
    }
    await page.getByLabel(lf.weightKg).fill('9000');
    await submit.click();
    await expect(page).toHaveURL(/\/cliente\/cargas\/[0-9a-f-]{36}$/u);
    return page.url().split('/').at(-1) ?? '';
  };
  const first = await send('Refacciones en tarimas (prueba)', after);
  await shot(page, 'q5-carga-pedida', page.getByTestId('brokered-load'));
  const second = await send('Empaques en tarimas (prueba)', false);
  await shot(page, 'q5-carga-boton', page.getByTestId('brokered-load'));
  if (after) {
    await page.getByTestId('request-urgent-quote').click();
    await expect(page.getByTestId('request-urgent-quote')).toHaveCount(0);
  }
  const desk = await browser.newPage();
  await signInOnWeb(desk, 'logistica');
  await desk.goto('/logistica');
  await shot(
    desk,
    'q5-logistica-inicio',
    after ? desk.getByRole('region', { name: 'Cotizaciones urgentes' }) : undefined,
    true,
  );
  await desk.goto('/logistica/cargas');
  await shot(desk, 'q5-logistica-cargas', desk.getByRole('row').nth(1), true);
  if (after) {
    await desk.getByLabel(logisticsLoadsCopy.filters.urgent).check();
    await desk.getByRole('button', { name: logisticsLoadsCopy.filters.apply }).click();
    await expect(desk).toHaveURL(/urgente=1/u);
    await shot(desk, 'q5-logistica-filtro');
  }
  await desk.goto(`/logistica/cargas/${first}`);
  await shot(desk, 'q5-logistica-detalle');
  await desk.goto('/logistica/notificaciones');
  await shot(desk, 'q5-logistica-avisos');
  await desk.close();

  // The carrier that receives it does not learn that it was urgent.
  const staff = await signInAsStaff('admin');
  await staff.rpc('admin_quote_brokered_load', {
    p_load_id: first,
    p_client_price_cents: 2_000_000,
    p_carrier_price_cents: 1_800_000,
  });
  await page.goto(`/cliente/cargas/${first}`);
  await page.getByRole('button', { name: brokeredCopy.shipper.approve('$20,000') }).click();
  await page.waitForTimeout(2500);
  const jose = await browser.newPage();
  await signInOnWeb(jose, 'jose');
  await jose.goto(`/transportista/cargas/${first}`);
  await expect(jose.locator('main')).toContainText('Monterrey');
  await expect(jose.locator('main')).not.toContainText(/urgente/iu);
  await shot(jose, 'q5-transportista');
  await jose.close();
  for (const id of [first, second]) await sofia.rpc('cancel_load', { p_load_id: id });
});
