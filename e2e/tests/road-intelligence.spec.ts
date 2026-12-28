import { expect, test, type Page } from '@playwright/test';
import { fleetCopy, roadPreferenceLabels, roadsCopy } from '@transport/shared';

import { ids } from '../support/demo';
import { signInOnWeb, waitForHydration } from '../support/web';

// Road intelligence (H4, D31). The pilot corridor MTY ↔ GDL comes from the
// migration (also in production): the main way by Saltillo and San Luis
// Potosí and an alternative by Zacatecas and Aguascalientes, with the CAPUFE
// tariffs of Los Chorros and Lagos de Moreno ($306 + $442 for a 5-axle truck)
// and the other tariffs "Sin dato". Andrea sees the suggested road of the
// flatbed load MTY → Tlaquepaque, the admin corrects a tariff and Andrea sees
// it, then she avoids Saltillo – Matehuala on her MTY → GDL route and the road
// switches to the alternative. The preference is cleared at the end.

const MAIN = 'MTY–GDL por Saltillo y San Luis Potosí';
const ALTERNATIVE = 'MTY–GDL por Zacatecas y Aguascalientes';
const AVOIDED = 'Saltillo – Matehuala · 57';
const f = roadsCopy.admin.form;

async function openLoad(page: Page) {
  await page.goto(`/transportista/cargas/${ids.flatbedLoad}`);
  await expect(page.getByRole('heading', { name: roadsCopy.section })).toBeVisible();
}

test('the suggested road shows the catalog tolls, follows the admin and the avoided segments', async ({
  page,
  browser,
}) => {
  await test.step('Andrea sees the suggested road and its estimated tolls', async () => {
    await signInOnWeb(page, 'andrea');
    await openLoad(page);
    await expect(page.getByText(MAIN, { exact: true })).toBeVisible();
    await expect(page.getByText(`${roadsCopy.tolls}: desde $748`)).toBeVisible();
    await expect(page.getByText(roadsCopy.tollsMissing)).toBeVisible();
    await expect(page.getByText(/estimado · CAPUFE/u).first()).toBeVisible();
  });

  await test.step('the route is mandatory, with its map, tolls ("cuota" or "libre") and kilometres', async () => {
    // T2 (D31-E1). Without NEXT_PUBLIC_GOOGLE_MAPS_API_KEY the map shows its
    // alternative: the diagram through the points of the route and the list.
    const section = page.locator('section', {
      has: page.getByRole('heading', { name: roadsCopy.section }),
    });
    await expect(section.getByText(roadsCopy.mandatory)).toBeVisible();
    await expect(section.getByText(roadsCopy.mandatoryHint, { exact: false })).toBeVisible();
    const segments = section.getByTestId('assigned-route-segments').getByRole('listitem');
    expect(await segments.count()).toBeGreaterThan(1);
    await expect(segments.filter({ hasText: 'Cuota' }).first()).toBeVisible();
    await expect(segments.first()).toContainText(/\d km/u);
    await expect(page.getByRole('img', { name: roadsCopy.map.unavailable })).toBeVisible();
    await expect(page.getByText(roadsCopy.map.unavailableHint)).toBeVisible();
    const maps = page.getByRole('link', { name: roadsCopy.map.openGoogleMaps });
    const href = new URL((await maps.getAttribute('href')) ?? '');
    expect(href.origin + href.pathname).toBe('https://www.google.com/maps/dir/');
    // The corridor by Saltillo and San Luis Potosí pins the navigation.
    expect(href.searchParams.get('waypoints')?.split('|').length).toBeGreaterThan(1);
    // W5 (D31-E3): Waze too, with the warning; and this route is of the
    // catalog, so it says it does not consider the restrictions of a truck.
    const waze = page.getByRole('link', { name: roadsCopy.map.openWaze });
    expect(await waze.getAttribute('href')).toMatch(/^https:\/\/waze\.com\/ul\?ll=20\.\d+/u);
    await expect(
      page.getByText(roadsCopy.map.navigationNotForTrucks, { exact: false }),
    ).toBeVisible();
    await expect(page.getByText(roadsCopy.truck.unchecked)).toBeVisible();
    await expect(page.getByText(roadsCopy.truck.label)).toHaveCount(0);
  });

  await test.step('the admin records the 5-axle tariff of Lagos de Moreno – Zapotlanejo', async () => {
    const admin = await browser.newPage();
    await signInOnWeb(admin, 'admin');
    await admin.goto('/admin/carreteras');
    const segment = admin
      .getByRole('listitem')
      .filter({ has: admin.getByRole('heading', { name: 'Lagos de Moreno – Zapotlanejo' }) });
    const toll = segment.locator('details').filter({ hasText: f.editToll });
    await toll.getByText(f.editToll).click();
    await toll.getByLabel(f.tollAmount).fill('700');
    await toll.getByLabel(f.source, { exact: true }).fill('Prueba E2E');
    await toll.getByRole('button', { name: f.setToll }).click();
    await expect(toll.getByText(f.saved)).toBeVisible();
    // Saved: the form is empty again for the next tariff.
    await expect(toll.getByLabel(f.tollAmount)).toHaveValue('');
    await expect(toll.getByLabel(f.source, { exact: true })).toHaveValue('');
    await admin.close();
  });

  await test.step('Andrea sees the corrected total', async () => {
    await openLoad(page);
    await expect(page.getByText(`${roadsCopy.tolls}: desde $1,448`)).toBeVisible();
  });

  const route = page.getByRole('region', {
    name: fleetCopy.routes.item('Monterrey', 'Guadalajara'),
  });

  await test.step('she avoids Saltillo – Matehuala and the road takes the alternative', async () => {
    await page.goto('/transportista/rutas');
    await route.getByLabel(roadsCopy.preferences.segmentLabel).selectOption({ label: AVOIDED });
    await route
      .getByLabel(roadsCopy.preferences.kindLabel)
      .selectOption({ label: roadPreferenceLabels.avoid });
    await route.getByRole('button', { name: roadsCopy.preferences.save }).click();
    await expect(route.getByText(roadsCopy.preferences.saved)).toBeVisible();
    await expect(route.getByText(AVOIDED)).toBeVisible();

    await openLoad(page);
    await expect(page.getByText(ALTERNATIVE, { exact: true })).toBeVisible();
  });

  await test.step('clearing the preference brings the main road back', async () => {
    await page.goto('/transportista/rutas');
    const remove = route.getByRole('button', {
      name: `${roadsCopy.preferences.remove}: Saltillo – Matehuala`,
    });
    await remove.click();
    // The segment leaves the list once the action has answered. Leaving the
    // page before that cancels the request and the preference stays (X15:
    // "Guardar tramo", which this step used to wait for, is always there).
    await expect(remove).toHaveCount(0);
    await openLoad(page);
    await expect(page.getByText(MAIN, { exact: true })).toBeVisible();
  });
});

// Q4: React empties a form after its action, so a refused save used to undo
// the boxes and the lists the admin had just marked. The segment is made here,
// belongs to no corridor and ends archived; the corridor is never saved.
test('a refused save of the road catalog keeps what the admin marked', async ({ page }) => {
  const run = Date.now().toString(36).toUpperCase();
  const name = `Tramo de prueba ${run}`;
  await signInOnWeb(page, 'admin');
  await page.goto('/admin/carreteras');
  const segment = page
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name, exact: true }) });

  await test.step('a new segment: refused without its distance, then saved', async () => {
    const form = page.locator('details').filter({ hasText: f.newSegment });
    await waitForHydration(form.getByLabel(f.code));
    await form.getByText(f.newSegment).click();
    await form.getByLabel(f.code).fill(`E2E-${run}`);
    await form.getByLabel(f.name, { exact: true }).fill(name);
    await form.getByLabel(f.fromCity).fill('Saltillo');
    await form.getByLabel(f.fromState).fill('Coahuila');
    await form.getByLabel(f.fromLat).fill('25.4383');
    await form.getByLabel(f.fromLng).fill('-100.9737');
    await form.getByLabel(f.toCity).fill('Monterrey');
    await form.getByLabel(f.toState).fill('Nuevo León');
    await form.getByLabel(f.toLat).fill('25.6866');
    await form.getByLabel(f.toLng).fill('-100.3161');
    await form.getByLabel(f.source, { exact: true }).fill('Prueba E2E');
    await form.getByLabel(f.dataStatus).selectOption('verified');
    await form.getByLabel(f.isToll).check();
    await form.getByRole('button', { name: f.save }).click();
    await expect(form.getByLabel(f.distanceKm)).toHaveAttribute('aria-invalid', 'true');
    await expect(form.getByLabel(f.isToll)).toBeChecked();
    await expect(form.getByLabel(f.dataStatus)).toHaveValue('verified');
    await expect(form.getByLabel(f.name, { exact: true })).toHaveValue(name);

    await form.getByLabel(f.distanceKm).fill('90');
    await form.getByRole('button', { name: f.save }).click();
    await expect(segment).toBeVisible();
    await expect(
      segment.getByText(`${roadsCopy.admin.columns.toll}: ${roadsCopy.admin.yes}`),
    ).toBeVisible();
    // Saved: the form is empty again for the next segment.
    await expect(form.getByLabel(f.code)).toHaveValue('');
    await expect(form.getByLabel(f.isToll)).not.toBeChecked();
    await expect(form.getByLabel(f.dataStatus)).toHaveValue('estimated');
  });

  await test.step('a tariff without its source keeps the class', async () => {
    const form = segment.locator('details').filter({ hasText: f.editToll });
    await form.getByText(f.editToll).click();
    await form.getByLabel(f.tollClass).selectOption('c9');
    await form.getByLabel(f.dataStatus).selectOption('verified');
    await form.getByLabel(f.tollAmount).fill('100');
    await form.getByRole('button', { name: f.setToll }).click();
    await expect(form.getByLabel(f.source, { exact: true })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await expect(form.getByLabel(f.tollClass)).toHaveValue('c9');
    await expect(form.getByLabel(f.dataStatus)).toHaveValue('verified');
    await form.getByLabel(f.source, { exact: true }).fill('Prueba E2E');
    await form.getByRole('button', { name: f.setToll }).click();
    await expect(form.getByLabel(f.tollAmount)).toHaveValue('');
    await expect(form.getByLabel(f.tollClass)).toHaveValue('c5');
  });

  await test.step('a risk without its source keeps the level', async () => {
    const form = segment.locator('details').filter({ hasText: f.newRisk });
    await form.getByText(f.newRisk).click();
    await form.getByLabel(f.level).selectOption('low');
    await form.getByLabel(f.dataStatus).selectOption('verified');
    await form.getByLabel(f.description).fill('Aviso de prueba');
    await form.getByLabel(f.fromHour).fill('1');
    await form.getByLabel(f.toHour).fill('5');
    await form.getByRole('button', { name: f.save }).click();
    await expect(form.getByLabel(f.source, { exact: true })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await expect(form.getByLabel(f.level)).toHaveValue('low');
    await expect(form.getByLabel(f.dataStatus)).toHaveValue('verified');
    await form.getByLabel(f.source, { exact: true }).fill('Prueba E2E');
    await form.getByRole('button', { name: f.save }).click();
    await expect(form.getByLabel(f.description)).toHaveValue('');
    await expect(form.getByLabel(f.level)).toHaveValue('high');
  });

  await test.step('an edited segment keeps its boxes, and the next save stores them', async () => {
    const form = segment.locator('details').filter({ hasText: f.editSegment });
    await form.getByText(f.editSegment).click();
    await expect(form.getByLabel(f.isToll)).toBeChecked();
    await form.getByLabel(f.isToll).uncheck();
    await form.getByLabel(f.archived).check();
    await form.getByLabel(f.dataStatus).selectOption('estimated');
    await form.getByLabel(f.distanceKm).fill('');
    await form.getByRole('button', { name: f.save }).click();
    await expect(form.getByLabel(f.distanceKm)).toHaveAttribute('aria-invalid', 'true');
    await expect(form.getByLabel(f.isToll)).not.toBeChecked();
    await expect(form.getByLabel(f.archived)).toBeChecked();
    await expect(form.getByLabel(f.dataStatus)).toHaveValue('estimated');
    await form.getByLabel(f.distanceKm).fill('95');
    await form.getByRole('button', { name: f.save }).click();
    await expect(
      segment.getByText(`${roadsCopy.admin.columns.toll}: ${roadsCopy.admin.no}`),
    ).toBeVisible();
    await expect(segment.getByText(roadsCopy.admin.archived, { exact: true })).toBeVisible();
    // The form shows what was saved.
    await expect(form.getByLabel(f.distanceKm)).toHaveValue('95');
    await expect(form.getByLabel(f.isToll)).not.toBeChecked();
    await expect(form.getByLabel(f.archived)).toBeChecked();
    await expect(form.getByLabel(f.dataStatus)).toHaveValue('estimated');
  });

  await test.step('a corridor without a name keeps its boxes', async () => {
    const form = page
      .getByRole('listitem')
      .filter({ has: page.getByText(MAIN, { exact: true }) })
      .locator('details')
      .filter({ hasText: f.editCorridor });
    await form.getByText(f.editCorridor).click();
    await expect(form.getByLabel(f.bidirectional)).toBeChecked();
    await form.getByLabel(f.bidirectional).uncheck();
    await form.getByLabel(f.archived).check();
    await form.getByLabel(f.name, { exact: true }).fill('');
    await form.getByRole('button', { name: f.save }).click();
    await expect(form.getByLabel(f.name, { exact: true })).toHaveAttribute('aria-invalid', 'true');
    await expect(form.getByLabel(f.bidirectional)).not.toBeChecked();
    await expect(form.getByLabel(f.archived)).toBeChecked();
  });
});
