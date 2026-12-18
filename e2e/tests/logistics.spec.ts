import { expect, test } from '@playwright/test';
import {
  adminPanelCopy,
  brokeredCopy,
  DIRECT_PUBLISHING_CLOSED,
  loadsCopy,
  notificationsInboxCopy,
  secondFactorCopy,
  tripStatusLabels,
} from '@transport/shared';

import {
  counterOffer,
  makeOffer,
  pendingShipperOffer,
  signInAs,
  signInAsStaff,
} from '../support/actors';
import { hoursFromNow, toDateTimeLocal } from '../support/data';
import { ids } from '../support/demo';
import { confirmDialog, signInOnWeb } from '../support/web';

// Logística (W2, D39-E1): every load of a client goes through it.
//   1. Sofía keeps a load as a draft (it needs a price), sends it to
//      Transport from its screen, Logística quotes it in its area, she
//      accepts and the load is published; José offers, Logística counters and
//      takes his answer, and follows the trip (W3).
//   2. Logística lands in its area with the second factor and opens nothing
//      of the admin's, and its session reads nothing that is not brokered.

const b = brokeredCopy;
const lf = loadsCopy.form;

test('a draft goes to Transport and Logística takes it to a contract', async ({
  page,
  browser,
}) => {
  await signInOnWeb(page, 'sofia');

  await test.step('the form sends the load: there is no direct publishing', async () => {
    await page.goto('/cliente/cargas/nueva');
    await expect(page.getByRole('button', { name: b.shipper.submit })).toBeVisible();
    await expect(page.getByRole('button', { name: lf.publish })).toHaveCount(0);
    await expect(page.getByLabel(b.shipper.toggle)).toHaveCount(0);
  });

  let loadId = '';
  await test.step('Sofía keeps a draft, which asks for a price', async () => {
    const streets = page.getByRole('textbox', { name: lf.street });
    await page.locator('#field-origin').selectOption({ label: 'Monterrey, Nuevo León' });
    await streets.nth(0).fill('Av. Constitución 400, Centro');
    await page.locator('#field-destination').selectOption({ label: 'Guadalajara, Jalisco' });
    await streets.nth(1).fill('Av. Vallarta 3000, Vallarta Poniente');
    await page.getByLabel(lf.pickupStart).fill(toDateTimeLocal(hoursFromNow(72)));
    await page.getByLabel(lf.pickupEnd).fill(toDateTimeLocal(hoursFromNow(78)));
    await page.getByLabel(lf.deliveryStart).fill(toDateTimeLocal(hoursFromNow(96)));
    await page.getByLabel(lf.deliveryEnd).fill(toDateTimeLocal(hoursFromNow(102)));
    await page.getByLabel(lf.cargoType).selectOption('palletized');
    await page.getByLabel(lf.description).fill('Empaques en tarimas (W2)');
    await page.getByLabel(lf.weightKg).fill('9000');
    await page.getByLabel(lf.unitType).selectOption('torton');
    await page.getByRole('button', { name: lf.saveDraft }).click();
    await expect(page.getByText(b.shipper.draftPrice)).toBeVisible();
    await page.getByLabel(b.shipper.targetPrice).fill('21000');
    await page.getByRole('button', { name: lf.saveDraft }).click();
    await expect(page).toHaveURL(/\/cliente\/cargas\/[0-9a-f-]{36}$/u);
    loadId = page.url().split('/').at(-1) ?? '';
    await expect(page.getByText(b.shipper.draftNotice)).toBeVisible();
    await expect(
      page.getByRole('button', { name: loadsCopy.actions.publish, exact: true }),
    ).toHaveCount(0);
  });

  await test.step('nor does the RPC publish it', async () => {
    const sofia = await signInAs('sofia');
    const { error } = await sofia.rpc('publish_load', { p_load_id: loadId });
    expect(error?.details).toBe(DIRECT_PUBLISHING_CLOSED);
  });

  await test.step('she sends it to Transport, with its price as the target', async () => {
    await page.getByRole('button', { name: b.shipper.submit }).click();
    await expect(page.getByText(b.shipper.stage.requested).first()).toBeVisible();
    await expect(page.getByText('$21,000')).toBeVisible();
  });

  await test.step('her list shows where the quote is', async () => {
    await page.goto('/cliente/cargas?estado=requested');
    const row = page
      .getByRole('row')
      .filter({ has: page.locator(`a[href="/cliente/cargas/${loadId}"]`) });
    await expect(row).toContainText(b.shipper.stage.requested);
    await page.goto('/cliente/cargas?estado=draft');
    await expect(page.locator(`a[href="/cliente/cargas/${loadId}"]`)).toHaveCount(0);
    await page.goto(`/cliente/cargas/${loadId}`);
  });

  const logistics = await signInAsStaff('logistica');
  const desk = await browser.newPage();
  await test.step('Logística quotes it: $20,000 to her, $18,000 to the carriers', async () => {
    const { data: notice } = await logistics
      .from('notifications')
      .select('type')
      .eq('data->>loadId', loadId);
    expect(notice).toEqual([{ type: 'brokered_load_requested' }]);
    await signInOnWeb(desk, 'logistica');
    // From the notice of the new load to its screen.
    await desk.goto('/logistica/notificaciones');
    await desk.getByRole('button', { name: notificationsInboxCopy.open }).first().click();
    await expect(desk).toHaveURL(new RegExp(`/logistica/cargas/${loadId}$`, 'u'));
    await desk.goto('/logistica?etapa=toQuote');
    await desk.locator(`a[href="/logistica/cargas/${loadId}"]`).click();
    await expect(desk.getByText('Empaques en tarimas (W2)')).toBeVisible();
    const quote = desk.getByTestId('brokered-quote');
    await quote.getByLabel(b.admin.clientPrice).fill('20000');
    await quote.getByLabel(b.admin.carrierPrice).fill('18000');
    await quote.getByRole('button', { name: b.admin.quote }).click();
    await confirmDialog(desk, adminPanelCopy.confirm.quote.confirm);
    await expect(desk.getByText(b.admin.saved)).toBeVisible();
    await expect(desk.getByText(b.admin.stage.waitingClient).first()).toBeVisible();
  });

  await test.step('Sofía accepts her price, which publishes the load', async () => {
    await page.reload();
    await page.getByRole('button', { name: b.shipper.approve('$20,000') }).click();
    await expect(page.getByText(b.shipper.stage.searching).first()).toBeVisible();
    await expect(page.getByText('$18,000')).toHaveCount(0);
  });

  await test.step('José offers, Logística counters with the rate and he takes it', async () => {
    const jose = await signInAs('jose');
    const offerId = await makeOffer(jose, {
      loadId,
      amountCents: 1_900_000,
      vehicleId: ids.jsmUnit,
    });
    await desk.reload();
    const row = desk.getByTestId(`brokered-offer-${offerId}`);
    await expect(row).toContainText('$19,000');
    await row.getByText(b.admin.counter, { exact: true }).click();
    await row.getByLabel(b.admin.counterAmount).fill('17500');
    await row.getByRole('button', { name: b.admin.send }).click();
    await confirmDialog(desk, adminPanelCopy.confirm.counterBrokeredOffer.confirm);
    // Its own row, not the amount the dialog repeats.
    await expect(desk.getByRole('row').filter({ hasText: '$17,500' })).toBeVisible();

    const second = await counterOffer(jose, await pendingShipperOffer(jose, loadId), 1_800_000);
    await desk.reload();
    const last = desk.getByTestId(`brokered-offer-${second}`);
    await last.getByRole('button', { name: b.admin.accept, exact: true }).click();
    await confirmDialog(desk, adminPanelCopy.confirm.acceptBrokeredOffer.confirm);
    await expect(desk.getByTestId('brokered-margin')).toHaveText('$2,000');
    await expect(desk.getByTestId('brokered-trip')).toContainText(
      tripStatusLabels.pending_assignment,
    );
  });

  await test.step('the trip is in its list, and Sofía follows it at her price', async () => {
    await desk.goto('/logistica/viajes');
    const row = desk
      .getByRole('row')
      .filter({ has: desk.locator(`a[href="/logistica/cargas/${loadId}"]`) });
    await expect(row).toContainText(tripStatusLabels.pending_assignment);
    await expect(row).toContainText('Monterrey → Guadalajara');
    await desk.close();

    const { data: trip } = await logistics.from('trips').select('id').eq('load_id', loadId);
    await page.goto(`/cliente/viajes/${trip?.[0]?.id ?? ''}`);
    await expect(page.getByText('$20,000').first()).toBeVisible();
    await expect(page.getByText('$18,000')).toHaveCount(0);
  });
});

test('Logística lands in its area, with the second factor and nothing of the admin', async ({
  page,
}) => {
  await signInOnWeb(page, 'logistica');
  await expect(page).toHaveURL(/\/logistica$/u);
  await expect(page.getByRole('heading', { name: b.logistics.title })).toBeVisible();
  // The seed's brokered load (I6), with both prices.
  const row = page.getByRole('row').filter({ hasText: 'Apodaca → Zapopan' });
  await expect(row).toContainText('$12,000');
  await expect(row).toContainText('$10,800');

  for (const path of [
    '/admin',
    '/admin/usuarios',
    '/admin/ajustes',
    '/admin/intermediadas',
    '/cliente',
    '/transportista',
  ]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/logistica$/u);
  }

  const logistics = await signInAsStaff('logistica');
  const { data: loads } = await logistics.from('loads').select('brokered');
  expect(loads?.length).toBeGreaterThan(0);
  expect(loads?.every((load) => load.brokered)).toBe(true);
  for (const table of [
    'documents',
    'companies',
    'audit_log',
    'freight_ledgers',
    'trip_events',
    'incidents',
    'messages',
  ] as const) {
    const { data } = await logistics.from(table).select('id').limit(1);
    expect(data ?? [], table).toEqual([]);
  }
  expect((await logistics.rpc('admin_freight_ledger')).error?.code).toBe('42501');

  // Without the second factor, not even the brokered loads.
  const password = await signInAs('logistica');
  expect((await password.from('loads').select('id')).data).toEqual([]);
  expect((await password.from('notifications').select('id')).data).toEqual([]);
  expect((await password.rpc('admin_brokered_loads')).error?.code).toBe('42501');
});

test('Logística without the code stays at the second factor', async ({ page }) => {
  await page.goto('/login?next=%2Flogistica');
  await page.getByLabel('Correo o teléfono').fill('logistica@demo.test');
  await page.getByLabel('Contraseña', { exact: true }).fill('Demo1234');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByLabel(secondFactorCopy.codeLabel)).toBeVisible();
  await page.goto('/logistica');
  await expect(page).toHaveURL(/\/segundo-factor\?next=%2Flogistica$/u);
});

// The operations center: Inicio, Cargas, Viajes, Directorio, Finanzas and
// Equipo. The primary profile sees every tab; permissions gate the rest.
const logisticsTabs = [
  '/logistica',
  '/logistica/cargas',
  '/logistica/viajes',
  '/logistica/directorio',
  '/logistica/finanzas',
  '/logistica/equipo',
] as const;

test('the primary profile sees every tab of Logística and opens each one', async ({
  page,
}) => {
  await signInOnWeb(page, 'logistica');
  await expect(page).toHaveURL(/\/logistica$/u);

  await test.step('the navigation links to every tab', async () => {
    for (const href of logisticsTabs.slice(1)) {
      await expect(page.locator(`a[href="${href}"]`).first()).toBeVisible();
    }
  });

  await test.step('each tab opens without bouncing back to the start', async () => {
    for (const path of logisticsTabs) {
      await page.goto(path);
      await expect(page).toHaveURL(new RegExp(`${path}$`, 'u'));
    }
  });
});

test('the team row is only readable with the second factor', async () => {
  const logistics = await signInAsStaff('logistica');
  const { data: own } = await logistics.from('logistics_staff').select('is_primary, active');
  expect(own?.length).toBeGreaterThan(0);
  expect(own?.every((row) => row.active)).toBe(true);

  // Password only: neither the team, its invitations nor its action log.
  const password = await signInAs('logistica');
  for (const table of [
    'logistics_staff',
    'logistics_invitations',
    'logistics_action_log',
  ] as const) {
    const { data } = await password.from(table).select('*').limit(1);
    expect(data ?? [], table).toEqual([]);
  }
});

test('clients and carriers have no way into the tabs of Logística', async ({ page }) => {
  await signInOnWeb(page, 'sofia');
  for (const path of logisticsTabs) {
    await page.goto(path);
    await expect(page).not.toHaveURL(new RegExp(`${path}$`, 'u'));
  }
});
