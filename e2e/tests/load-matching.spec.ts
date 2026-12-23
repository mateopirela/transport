import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';
import { carrierWebCopy, loadMatchingCopy } from '@transport/shared';

import { loadWithCarriers, signInAs } from '../support/actors';
import { ids } from '../support/demo';
import { signInOnWeb } from '../support/web';

// N3: a published load reaches only the carriers with a unit that may take it.
// The rabón of Fletes Tapatíos has neither its body nor its length recorded: its
// Gerente sees the load, with what to complete. Transportes Regios has no rabón
// and does not see it. Logística reads how many carriers each load reaches.
// Every case of the rule is in 135_load_matching.test.sql. With
// E2E_SCREENSHOTS_DIR set, each screen leaves a full-page screenshot there.

const c = loadMatchingCopy.carrier;
const l = loadMatchingCopy.logistics;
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

test('a load reaches the carriers whose unit may take it, and Logística knows how many', async ({
  page,
  browser,
}) => {
  const sofia = await signInAs('sofia');
  const rabon = await loadWithCarriers(sofia, {
    unitType: 'rabon',
    weightKg: 6000,
    truck: { truckType: 'rabon', bodyType: 'dry_van', bodyLengthFt: 22, doubleTrailer: false },
  });
  const nobody = await loadWithCarriers(sofia, {
    unitType: 'flatbed',
    weightKg: 20000,
    truck: { truckType: 'fifth_wheel', bodyType: 'flatbed', bodyLengthFt: 53, doubleTrailer: true },
  });

  await test.step('Carmen sees it, and what her rabón lacks', async () => {
    await signInOnWeb(page, 'carmen');
    await page.goto('/transportista/cargas?unidad=rabon');
    const row = page
      .getByRole('row')
      .filter({ has: page.locator(`a[href="/transportista/cargas/${rabon}"]`) });
    await expect(row).toContainText(c.tag);
    await shot(page, 'carrier-list');
    await page.goto(`/transportista/cargas/${rabon}`);
    const notice = page.getByTestId('missing-unit-data');
    await expect(notice).toContainText(c.body(['body', 'length']));
    await expect(notice.getByRole('link', { name: c.complete })).toHaveAttribute(
      'href',
      `/transportista/flota/unidades/${ids.rabon}`,
    );
    await shot(page, 'carrier-load');
    await page.goto(`/transportista/cargas/${nobody}`);
    await expect(page.getByText(carrierWebCopy.detail.notFound)).toBeVisible();
  });

  await test.step('Héctor, without a rabón, does not', async () => {
    const other = await browser.newPage();
    await signInOnWeb(other, 'hector');
    await other.goto(`/transportista/cargas/${rabon}`);
    await expect(other.getByText(carrierWebCopy.detail.notFound)).toBeVisible();
    await other.close();
  });

  await test.step('Logística reads how many carriers each one reaches', async () => {
    const desk = await browser.newPage();
    await signInOnWeb(desk, 'logistica');
    await desk.goto(`/logistica/cargas/${rabon}`);
    // Visible, not only in the page: what streams in is hidden until it is complete.
    await expect(desk.getByTestId('load-reach')).toBeVisible();
    await expect(desk.getByTestId('load-reach')).toContainText(/1 de \d+ transportistas/u);
    await expect(desk.getByTestId('load-reach')).toContainText(l.incomplete(1));
    await shot(desk, 'logistics-reach');
    await desk.goto(`/logistica/cargas/${nobody}`);
    await expect(desk.getByTestId('load-reaches-none')).toBeVisible();
    await expect(desk.getByTestId('load-reaches-none')).toContainText(l.noneTitle);
    await shot(desk, 'logistics-none');
    await desk.close();
  });
});
