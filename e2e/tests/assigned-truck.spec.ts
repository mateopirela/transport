import { expect, test } from '@playwright/test';
import { assignedTruckCopy, roadsCopy } from '@transport/shared';

import { ids } from '../support/demo';
import { signInOnWeb } from '../support/web';

// N5: the client sees the truck of its trip, and the carrier reads "Ruta
// sugerida por Logística" under its maps. Only reads, on trips of the seed,
// and runs before trip-cancel-release.spec.ts, which cancels Sofía's.

const c = assignedTruckCopy;

test('the client sees the truck assigned to its load and its trip', async ({ page }) => {
  const card = page.getByTestId('assigned-truck');
  await signInOnWeb(page, 'ana');

  await test.step('on the trip: type, size, plates, carrier, operator, camera and GPS', async () => {
    await page.goto(`/cliente/viajes/${ids.unloadingTrip}`);
    await expect(card.getByRole('heading', { name: c.title })).toBeVisible();
    for (const text of ['Quinta rueda · Caja seca', '53 pies', '82UR4C', 'Pedro López']) {
      await expect(card).toContainText(text);
    }
    await expect(card).toContainText(`${c.camera}${c.no}`);
    await expect(card).toContainText(`${c.gps}${c.yes}`);
    // Whose word it is; nobody checked it.
    await expect(card).toContainText(c.declared);
    await expect(card).not.toContainText(c.missing);
    // The client's own map is not the carrier's route.
    await expect(page.getByTestId('route-legend')).toHaveCount(0);
  });

  await test.step('and on the load', async () => {
    await page.getByRole('link', { name: 'Ver la carga' }).click();
    await expect(page).toHaveURL(/\/cliente\/cargas\//u);
    await expect(card).toContainText('82UR4C');
  });
});

test('a truck registered before its data was asked for says what is missing', async ({ page }) => {
  await signInOnWeb(page, 'sofia');
  await page.goto(`/cliente/viajes/${ids.assignedTrip}`);
  const card = page.getByTestId('assigned-truck');
  await expect(card).toContainText('Rabón');
  await expect(card).toContainText(`${c.camera}${c.missing}`);
  await expect(card).toContainText(`${c.gps}${c.missing}`);
  await expect(card).toContainText(c.missingHint);
});

test('the carrier reads that the route is suggested by Logística', async ({ page }) => {
  await signInOnWeb(page, 'andrea');
  await page.goto(`/transportista/cargas/${ids.flatbedLoad}`);
  const legend = page.getByTestId('route-legend');
  await expect(legend).toHaveCount(1);
  await expect(legend).toContainText(roadsCopy.legend.title);
  await expect(legend).toContainText(roadsCopy.legend.hint);
});
