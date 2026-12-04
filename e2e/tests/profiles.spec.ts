import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';
import {
  adjustmentsWebCopy,
  carrierWebCopy,
  freightCopy,
  managerCompanyCopy,
  providerStateLabels,
  shareLinksCopy,
  sharedDocumentsCopy,
} from '@transport/shared';

import { signInAs } from '../support/actors';
import { carrierName, ids } from '../support/demo';
import { signInOnWeb } from '../support/web';

// One walk per profile on the demo seed (G9, plan §G; T2 for the Gerente and
// the Coordinador: no business unit picker, Flota with its own filter and
// the coordinators, Cobranza only for the Gerente): the Cliente, the
// Gerente, the Coordinador (and what another business unit hides from him),
// the hombre-camión on the web and an anonymous visitor. They only read (the
// anonymous walk creates and revokes its own link), so they can run after the
// specs of G2–G7. With E2E_SCREENSHOTS_DIR set, each step leaves a full-page
// screenshot there (the G9 screenshots of the PR).

const shotsDir = process.env.E2E_SCREENSHOTS_DIR?.trim();

async function shot(page: Page, name: string): Promise<void> {
  if (!shotsDir) return;
  mkdirSync(shotsDir, { recursive: true });
  await page.screenshot({ path: join(shotsDir, `${name}.png`), fullPage: true });
}

const nav = carrierWebCopy.nav;
const fleet = carrierWebCopy.fleet;
const fleetSections = managerCompanyCopy.fleetSections;
const kpis = carrierWebCopy.dashboard.kpis;

test('Cliente: her trip in unloading, the carrier documents and the provider status', async ({
  page,
}) => {
  await signInOnWeb(page, 'ana');
  await expect(page).toHaveURL(/\/cliente/u);
  await shot(page, 'web-cliente-1-inicio');

  await page.goto(`/cliente/viajes/${ids.unloadingTrip}`);
  await expect(page.getByText(carrierName).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: sharedDocumentsCopy.client.title })).toBeVisible();
  await expect(
    page
      .getByText(providerStateLabels.pending)
      .or(page.getByText(providerStateLabels.approved))
      .first(),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: shareLinksCopy.button })).toBeVisible();
  await shot(page, 'web-cliente-2-viaje');
});

test('Gerente: the whole company without a picker, Flota by business unit and its coordinators', async ({
  page,
}) => {
  await signInOnWeb(page, 'jorge');
  await expect(page).toHaveURL(/\/transportista/u);
  // D19-E2: no picker in the top bar and no supervision per business unit;
  // the home is the whole company. D53: what Fulmis owes is on his home.
  await expect(page.getByLabel(managerCompanyCopy.fleetSections.filterLabel)).toHaveCount(0);
  // 'Supervisión' was the title of the removed section (its copy is gone too).
  await expect(page.getByRole('heading', { name: 'Supervisión' })).toHaveCount(0);
  await expect(page.getByRole('main').getByText('Corredor MTY–GDL')).toHaveCount(0);
  await expect(page.getByText(kpis.receivable, { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: freightCopy.collections.title })).toBeVisible();
  await shot(page, 'web-gerente-1-inicio');

  await page.getByRole('link', { name: nav.fleet, exact: true }).click();
  for (const unit of ['TRN-01', 'CS53-01', 'RF53-01']) {
    await expect(page.getByText(unit).first()).toBeVisible();
  }
  await expect(page.getByRole('link', { name: fleet.units.add })).toBeVisible();
  await shot(page, 'web-gerente-2-flota');

  // Flota's own filter lives in its URL and narrows only Flota.
  await page.getByLabel(fleetSections.filterLabel).selectOption({ label: 'Regional Monterrey' });
  await expect(page).toHaveURL(/\/transportista\/flota\/unidades\?unidad=[0-9a-f-]{36}$/u);
  await expect(page.getByText('RF53-01').first()).toBeVisible();
  await expect(page.getByText('CS53-01')).toHaveCount(0);
  // The filter follows to Operadores…
  await page.getByRole('link', { name: fleet.tabs.operators, exact: true }).click();
  await expect(page).toHaveURL(/\/transportista\/flota\/operadores\?unidad=/u);
  await expect(page.getByText('Raúl Méndez').first()).toBeVisible();
  await expect(page.getByText('Pedro López')).toHaveCount(0);
  // …and nothing outside Flota remembers it: the trips are the whole company's.
  await page.goto(`/transportista/viajes/${ids.unloadingTrip}`);
  await expect(page.getByText('CS53-01').first()).toBeVisible();
  await page.goto('/transportista/flota/unidades');
  await expect(page.getByText('CS53-01').first()).toBeVisible();
  // A unit that is not his own is ignored, never an error.
  await page.goto('/transportista/flota/unidades?unidad=00000000-0000-4000-8000-000000000000');
  await expect(page.getByText('CS53-01').first()).toBeVisible();
  await expect(page.getByText('RF53-01').first()).toBeVisible();

  // D52: the coordinators of the company, with their business units.
  await page.getByRole('link', { name: fleetSections.coordinators, exact: true }).click();
  await expect(page).toHaveURL(/\/transportista\/flota\/coordinadores$/u);
  const coordinators = page.getByTestId('coordinator-row');
  await expect(coordinators.filter({ hasText: 'Andrea Cavazos' })).toContainText(
    'Corredor MTY–GDL',
  );
  await expect(coordinators.filter({ hasText: 'Héctor Ibarra' })).toContainText(
    'Regional Monterrey',
  );
  await shot(page, 'web-gerente-3-coordinadores');
  await page.getByRole('link', { name: managerCompanyCopy.coordinators.invite }).click();
  await expect(page).toHaveURL(/\/transportista\/flota\/coordinadores\/invitar$/u);
  await expect(
    page.getByRole('heading', { name: adjustmentsWebCopy.coordinators.inviteTitle, level: 1 }),
  ).toBeVisible();
  await expect(page.getByLabel('Regional Monterrey')).toBeVisible();

  await page.getByRole('link', { name: managerCompanyCopy.title }).click();
  await expect(page).toHaveURL(/\/transportista\/empresa/u);
  await expect(page.getByText('Andrea Cavazos').first()).toBeVisible();
  await expect(page.getByText('Héctor Ibarra').first()).toBeVisible();
  await shot(page, 'web-gerente-4-mi-empresa');
});

test('Coordinador: only her business unit, without a picker, Cobranza or the coordinators', async ({
  page,
  browser,
}) => {
  await signInOnWeb(page, 'andrea');
  await expect(page.getByLabel(managerCompanyCopy.fleetSections.filterLabel)).toHaveCount(0);
  await expect(page.getByRole('link', { name: managerCompanyCopy.title })).toHaveCount(0);
  // D53: no Cobranza in her menu nor on her home, and its address sends her home.
  await expect(page.getByRole('link', { name: freightCopy.collections.title })).toHaveCount(0);
  await expect(page.getByText(kpis.receivable, { exact: true })).toHaveCount(0);
  await expect(page.getByText(kpis.respond, { exact: true })).toBeVisible();
  await shot(page, 'web-coordinadora-1-inicio');
  await page.goto('/transportista/cobranza');
  await expect(page).toHaveURL(/\/transportista$/u);

  await page.getByRole('link', { name: nav.fleet, exact: true }).click();
  await expect(page.getByText('CS53-01').first()).toBeVisible();
  await expect(page.getByText('RF53-01')).toHaveCount(0);
  await expect(page.getByText(fleet.managerOnly)).toBeVisible();
  await expect(page.getByRole('link', { name: fleet.units.add })).toHaveCount(0);
  // One business unit: nothing to filter. The coordinators are the Gerente's.
  await expect(page.getByLabel(fleetSections.filterLabel)).toHaveCount(0);
  await expect(
    page.getByRole('link', { name: fleetSections.coordinators, exact: true }),
  ).toHaveCount(0);
  await shot(page, 'web-coordinadora-2-flota');
  // Another unit's id in the URL shows nothing of that unit.
  await page.goto(`/transportista/flota/unidades?unidad=${ids.regionalUnit}`);
  await expect(page.getByText('CS53-01').first()).toBeVisible();
  await expect(page.getByText('RF53-01')).toHaveCount(0);
  await page.goto('/transportista/flota/coordinadores');
  await expect(page.getByText(fleetSections.coordinatorsManagerOnly)).toBeVisible();
  await expect(page.getByText('Héctor Ibarra')).toHaveCount(0);

  await page.goto('/transportista/flota/operadores');
  await expect(page.getByText('Pedro López').first()).toBeVisible();
  await expect(page.getByText('Raúl Méndez')).toHaveCount(0);
  await expect(page.getByText('Iván Garza')).toHaveCount(0);
  // D52 (D43): she invites operators from Flota.
  await expect(page.getByRole('link', { name: managerCompanyCopy.operators.invite })).toBeVisible();

  // The trip in unloading is the corridor's: Andrea opens it, Héctor cannot.
  await page.goto(`/transportista/viajes/${ids.unloadingTrip}`);
  await expect(page.getByText('CS53-01').first()).toBeVisible();
  await expect(page.getByText(/Unidad de negocio/u)).toHaveCount(0);
  await shot(page, 'web-coordinadora-3-viaje');

  const hector = await browser.newPage();
  await signInOnWeb(hector, 'hector');
  await hector.goto('/transportista/flota/operadores');
  await expect(hector.getByText('Iván Garza').first()).toBeVisible();
  await expect(hector.getByText('Pedro López')).toHaveCount(0);
  await hector.goto(`/transportista/viajes/${ids.unloadingTrip}`);
  await expect(hector.getByText(carrierWebCopy.trips.errors.notFound)).toBeVisible();
  await shot(hector, 'web-coordinador-4-sin-acceso');
  await hector.close();
});

test('Hombre-camión: one company, one truck and himself as its operator', async ({ page }) => {
  await signInOnWeb(page, 'jose');
  await expect(page).toHaveURL(/\/transportista/u);
  await shot(page, 'web-hombre-camion-1-inicio');

  await page.getByRole('link', { name: nav.fleet, exact: true }).click();
  await expect(page.getByText('JSM-01').first()).toBeVisible();
  await expect(page.getByText('CS53-01')).toHaveCount(0);
  // D19-E1: he registered no business unit: his internal one is never named.
  await expect(
    page.getByRole('columnheader', { name: fleet.units.columns.businessUnit }),
  ).toHaveCount(0);
  await expect(page.getByLabel(fleetSections.filterLabel)).toHaveCount(0);
  await expect(page.getByText('Principal')).toHaveCount(0);
  await shot(page, 'web-hombre-camion-2-flota');

  await page.goto('/transportista/flota/operadores');
  await expect(page.getByText('José Sánchez Medina').first()).toBeVisible();

  await page.getByRole('link', { name: nav.negotiations, exact: true }).click();
  await expect(page.getByRole('main')).toBeVisible();
  await shot(page, 'web-hombre-camion-3-negociaciones');
});

test('Anónimo: the sign-in wall, a public tracking link and a revoked one', async ({ browser }) => {
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto('/transportista');
  await expect(visitor).toHaveURL(/\/login/u);

  const ana = await signInAs('ana');
  const { data, error } = await ana.rpc('create_share_link', {
    p_kind: 'trip_tracking_public',
    p_trip_id: ids.unloadingTrip,
  });
  if (error) throw error;
  const link = Array.isArray(data) ? data[0] : data;
  if (!link) throw new Error('create_share_link returned nothing');

  await visitor.goto(`/compartido/${link.token}`);
  await expect(visitor.getByRole('heading', { name: 'Monterrey → Guadalajara' })).toBeVisible();
  await expect(visitor.getByText(carrierName).first()).toBeVisible();
  await expect(visitor.getByText('$')).toHaveCount(0);
  await shot(visitor, 'web-anonimo-1-seguimiento');

  const revoked = await ana.rpc('revoke_share_link', { p_id: link.id });
  if (revoked.error) throw revoked.error;
  await visitor.reload();
  await expect(visitor.getByText(shareLinksCopy.public.unavailableTitle).first()).toBeVisible();
  await shot(visitor, 'web-anonimo-2-revocado');
  await visitor.context().close();
});
