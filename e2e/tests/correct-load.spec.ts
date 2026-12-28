import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';
import {
  adminPanelCopy,
  brokeredCopy,
  carrierWebCopy,
  clientLoadStateLabels,
  loadCorrectionsCopy,
  loadsCopy,
  offersCopy,
} from '@transport/shared';

import { loadWithCarriers, makeOffer, signInAs } from '../support/actors';
import { ids } from '../support/demo';
import { confirmDialog, signInOnWeb, waitForHydration } from '../support/web';

// N10: the client corrects a load before it is contracted. A change of weight
// after accepting the price takes the load off the market, closes the offers
// and goes back to Logística, which quotes it again; a note does not. Every
// stage, permission and race is in 141_correct_load.test.sql and
// 58_brokered_loads_concurrency.test.sql. With E2E_SCREENSHOTS_DIR set, each
// screen leaves a full-page screenshot there.

const f = loadsCopy.form;
const c = loadCorrectionsCopy.client;
const l = loadCorrectionsCopy.logistics;
const b = brokeredCopy;
const shotsDir = process.env.E2E_SCREENSHOTS_DIR?.trim();

async function shot(page: Page, name: string): Promise<void> {
  if (!shotsDir) return;
  mkdirSync(shotsDir, { recursive: true });
  await page.screenshot({ path: join(shotsDir, `${name}.png`), fullPage: true });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(shotsDir, `${name}-390.png`) });
  if (size) await page.setViewportSize(size);
}

test('a change of weight after the price goes back to Logística, and a note does not', async ({
  page,
  browser,
}) => {
  const sofia = await signInAs('sofia');
  const loadId = await loadWithCarriers(sofia, {
    unitType: 'dry_van',
    weightKg: 12000,
    truck: {
      truckType: 'fifth_wheel',
      bodyType: 'dry_van',
      bodyLengthFt: 53,
      doubleTrailer: false,
    },
  });
  await makeOffer(await signInAs('jorge'), {
    loadId,
    amountCents: 2_500_000,
    vehicleId: ids.dryVan,
  });
  const state = page.getByText(clientLoadStateLabels.requested).first();

  await test.step('Sofía changes the weight and is asked before losing her price', async () => {
    await signInOnWeb(page, 'sofia');
    await page.goto(`/cliente/cargas/${loadId}`);
    await page.getByRole('link', { name: loadsCopy.detail.edit, exact: true }).click();
    await expect(page.getByTestId('priced-notice')).toContainText(c.pricedNotice('$45,000'));
    // The accepted price replaced the target: there is no price to write.
    await expect(page.locator('#field-price')).toHaveCount(0);
    const weight = page.getByLabel(f.weightKg);
    await waitForHydration(weight);
    await weight.fill('14000');
    await page.getByLabel(f.declaredValue).fill('800000');
    await shot(page, 'client-edit');
    await page.getByRole('button', { name: f.saveChanges }).click();
    await expect(page.getByRole('alertdialog')).toContainText(c.confirmTitle);
    if (shotsDir) {
      // The dialog alone: a full page would stretch behind it. After its animation.
      await page.waitForTimeout(500);
      await page.screenshot({ path: join(shotsDir, 'client-confirm.png') });
    }
    // Backing out saves nothing and keeps what she wrote.
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancelar' }).click();
    await expect(weight).toHaveValue('14000');
    await page.getByRole('button', { name: f.saveChanges }).click();
    await confirmDialog(page, c.confirm);
    await expect(page).toHaveURL(new RegExp(`/cliente/cargas/${loadId}$`, 'u'));
    await expect(state).toBeVisible();
    await expect(page.getByTestId('brokered-load')).toContainText(b.shipper.stageHelp.reopened);
    await expect(page.getByText('$45,000')).toHaveCount(0);
    await shot(page, 'client-reopened');
  });

  await test.step('Jorge no longer sees the load, and his offer says why', async () => {
    const jorge = await browser.newPage();
    await signInOnWeb(jorge, 'jorge');
    await jorge.goto(`/transportista/cargas/${loadId}`);
    await expect(jorge.getByText(carrierWebCopy.detail.notFound)).toBeVisible();
    const { data } = await (
      await signInAs('jorge')
    )
      .from('negotiations')
      .select('id')
      .eq('load_id', loadId)
      .single();
    await jorge.goto(`/transportista/negociaciones/${data?.id}`);
    await expect(jorge.getByText(offersCopy.statusReasons.load_changed)).toBeVisible();
    await shot(jorge, 'carrier-closed');
    await jorge.close();
  });

  await test.step('Logística reads what changed and quotes it again', async () => {
    const desk = await browser.newPage();
    await signInOnWeb(desk, 'logistica');
    await desk.goto(`/logistica/cargas/${loadId}`);
    await expect(desk.getByTestId('load-reopened')).toContainText(l.reopenedTitle);
    const history = desk.getByTestId('load-corrections');
    // Visible, not only in the page: what streams in is hidden until it is complete.
    await expect(history).toBeVisible();
    await expect(history).toContainText('12,000 kg');
    await expect(history).toContainText('14,000 kg');
    await expect(history).toContainText(l.clientPrice('$45,000'));
    await expect(history).toContainText(l.offersClosed(1));
    await shot(desk, 'logistics-corrections');
    const quote = desk.getByTestId('brokered-quote');
    const clientPrice = quote.getByLabel(b.admin.clientPrice);
    await waitForHydration(clientPrice);
    await clientPrice.fill('47000');
    await quote.getByLabel(b.admin.carrierPrice).fill('26000');
    await quote.getByRole('button', { name: b.admin.quote }).click();
    await confirmDialog(desk, adminPanelCopy.confirm.quote.confirm);
    await expect(desk.getByText(b.admin.saved)).toBeVisible();
    await desk.close();
  });

  await test.step('Sofía accepts the new price, and a note keeps it', async () => {
    await page.reload();
    await page.getByRole('button', { name: b.shipper.approve('$47,000') }).click();
    const searching = page.getByText(clientLoadStateLabels.searching).first();
    await expect(searching).toBeVisible();
    await page.getByRole('link', { name: loadsCopy.detail.edit, exact: true }).click();
    const notes = page.getByLabel(f.managerNotes);
    await waitForHydration(notes);
    await notes.fill('Preguntar por Laura en la caseta');
    await page.getByRole('button', { name: f.saveChanges }).click();
    await expect(page).toHaveURL(new RegExp(`/cliente/cargas/${loadId}$`, 'u'));
    await expect(page.getByText('Preguntar por Laura en la caseta')).toBeVisible();
    await expect(searching).toBeVisible();
    await expect(page.getByText('$47,000').first()).toBeVisible();
  });
});
