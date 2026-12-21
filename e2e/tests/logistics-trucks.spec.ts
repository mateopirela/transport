import { expect, test } from '@playwright/test';
import { logisticsTrucksCopy, unitTypeLabels } from '@transport/shared';

import { signInAs } from '../support/actors';
import { signInOnWeb } from '../support/web';

// Camiones disponibles (L6): a section of Cargas where Logística reads the units
// the carriers marked as free, without private fleet data. Nobody else reads it.

const c = logisticsTrucksCopy;

test('Logística reads the available trucks, filters them and sees no plate', async ({ page }) => {
  await signInOnWeb(page, 'logistica');
  await page.goto('/logistica/cargas');

  await test.step('the section opens from Cargas', async () => {
    await page.getByRole('link', { name: c.views.trucks }).click();
    await expect(page).toHaveURL(/vista=camiones/u);
    await expect(page.getByRole('heading', { name: c.title })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: c.columns.location })).toBeVisible();
    await expect(page.getByText('Transportes Regios del Norte').first()).toBeVisible();
  });

  await test.step('no plate and no exact point appear', async () => {
    const text = (await page.locator('main').innerText()).toUpperCase();
    for (const plate of ['82UR4C', '61UW3H', '47AF6R', '73UJ9D', '25AP8K']) {
      expect(text).not.toContain(plate);
    }
  });

  await test.step('it filters by unit type and by location, and clears them', async () => {
    await page.getByLabel(c.filters.unitType).selectOption('refrigerated');
    await page.getByRole('button', { name: c.filters.apply }).click();
    await expect(page).toHaveURL(/tipo=refrigerated/u);
    await expect(page.getByText('Transportes Regios del Norte').first()).toBeVisible();
    await expect(page.getByText('José Sánchez Medina')).toHaveCount(0);
    await expect(
      page.getByRole('cell', { name: unitTypeLabels.refrigerated }).first(),
    ).toBeVisible();

    await page.getByRole('link', { name: c.filters.clear }).click();
    await expect(page).not.toHaveURL(/tipo=/u);
    await expect(page.getByText('Transportes Regios del Norte').first()).toBeVisible();
    await page.getByLabel(c.filters.location).fill('Saltillo');
    await page.getByRole('button', { name: c.filters.apply }).click();
    await expect(page).toHaveURL(/ubicacion=Saltillo/u);
    await expect(page.getByText('Saltillo').first()).toBeVisible();
    await expect(page.getByText('Guadalajara')).toHaveCount(0);

    await page.getByLabel(c.filters.location).fill('Atlantida');
    await page.getByRole('button', { name: c.filters.apply }).click();
    await expect(page).toHaveURL(/ubicacion=Atlantida/u);
    await expect(page.getByText(c.emptyFiltered)).toBeVisible();
  });

  await test.step('the loads view is still one click away', async () => {
    await page
      .getByRole('navigation', { name: c.views.label })
      .getByRole('link', { name: c.views.loads })
      .click();
    await expect(page).not.toHaveURL(/vista=camiones/u);
  });
});

test('a client and a carrier do not run the RPC of the trucks', async () => {
  for (const actor of ['sofia', 'jorge'] as const) {
    const client = await signInAs(actor);
    const { error } = await client.rpc('logistics_available_trucks');
    expect(error?.code).toBe('42501');
  }
});
