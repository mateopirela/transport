import { expect, test } from '@playwright/test';
import {
  adminPanelCopy,
  assignedTruckCopy,
  brokeredCopy,
  clientLoadStateLabels,
  DIRECT_PUBLISHING_CLOSED,
  loadsCopy,
  logisticsHomeCopy,
  logisticsLoadsCopy,
  notificationsInboxCopy,
  offersCopy,
  secondFactorCopy,
  tripStatusLabels,
} from '@transport/shared';

import {
  counterOffer,
  deskClient,
  makeOffer,
  pendingShipperOffer,
  signInAs,
  signInAsStaff,
} from '../support/actors';
import { hoursFromNow, toDateTimeLocal } from '../support/data';
import { ids } from '../support/demo';
import { fillLoadUnit, confirmDialog, signInOnWeb } from '../support/web';

// Logística (W2, D39-E1, N-D4): every load of a client goes through it.
//   1. Sofía keeps a load as a draft (it needs a price), sends it to
//      Logística from its screen, Logística quotes it in its area, she
//      accepts and the load is published; José offers, Logística counters and
//      takes his answer, and follows the trip (W3).
//   2. Logística lands in its area with the second factor and opens nothing
//      of the admin's, and its session reads nothing that is not brokered.

const b = brokeredCopy;
const lf = loadsCopy.form;

test('a draft goes to Logística and Logística takes it to a contract', async ({
  page,
  browser,
}) => {
  await signInOnWeb(page, 'sofia');

  await test.step('the form sends the load: there is no direct publishing', async () => {
    await page.goto('/cliente/cargas/nueva');
    await expect(page.getByRole('button', { name: b.shipper.submit })).toBeVisible();
    await expect(page.getByRole('button', { name: lf.saveDraft })).toBeVisible();
    await expect(page.getByRole('button', { name: /publicar/iu })).toHaveCount(0);
  });

  const managerNotes = 'La báscula cierra a las 18:00 (N2)';
  let loadId = '';
  await test.step('Sofía keeps a draft without a price (N2)', async () => {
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
    // The axles on offer follow the truck, and another truck clears them.
    const axles = page.getByLabel(lf.axles, { exact: true });
    await page.getByLabel(lf.truck, { exact: true }).selectOption('fifth_wheel');
    await axles.selectOption('T3-S2');
    await page.getByLabel(lf.truck, { exact: true }).selectOption('torton');
    await expect(axles).toHaveValue('');
    await expect(axles.locator('option[value="T3-S2"]')).toHaveCount(0);
    await fillLoadUnit(page, {
      truck: 'torton',
      // The body of José's torton: another one would not reach him (N3).
      body: 'stake_bed',
      feet: 24,
      axles: 'any',
      declaredValue: '380000',
    });
    await page.getByLabel(lf.loadingMinutes).selectOption('90');
    await page.getByLabel(lf.requirementsText).fill('Botas y casco para entrar a la planta');
    await page.getByLabel(lf.insuranceRequirements).fill('Cobertura de robo total');
    await page.getByLabel(lf.managerNotes).fill(managerNotes);
    await page.getByLabel(lf.tolls).fill('1800');
    await page.getByRole('button', { name: lf.saveDraft }).click();
    await expect(page).toHaveURL(/\/cliente\/cargas\/[0-9a-f-]{36}$/u);
    loadId = page.url().split('/').at(-1) ?? '';
    await expect(page.getByText(b.shipper.draftNotice)).toBeVisible();
    // She reads back what she wrote.
    await expect(page.getByText(managerNotes)).toBeVisible();
    await expect(page.getByText('$380,000')).toBeVisible();
    await page.goto(`/cliente/cargas/${loadId}/editar`);
    await expect(page.getByLabel(lf.managerNotes)).toHaveValue(managerNotes);
    await page.getByLabel(b.shipper.draftTargetPrice).fill('21000');
    await page.getByRole('button', { name: lf.saveChanges }).click();
    await expect(page).toHaveURL(/\/cliente\/cargas\/[0-9a-f-]{36}$/u);
    await expect(page.getByRole('button', { name: /publicar/iu })).toHaveCount(0);
  });

  await test.step('nor does the RPC publish it', async () => {
    const sofia = await signInAs('sofia');
    const { error } = await sofia.rpc('publish_load', { p_load_id: loadId });
    expect(error?.details).toBe(DIRECT_PUBLISHING_CLOSED);
    // Nor can the admin open it again: the setting is retired (N-D4).
    const admin = await deskClient();
    const setting = await admin.rpc('admin_set_platform_setting', {
      p_key: 'loads.direct_publishing',
      p_value: true,
    });
    expect(setting.error?.message).toBe('unknown setting');
  });

  await test.step('she sends it to Logística, with its price as the target', async () => {
    await page.getByRole('button', { name: b.shipper.submit }).click();
    await expect(page.getByText(clientLoadStateLabels.requested).first()).toBeVisible();
    await expect(page.getByText('$21,000')).toBeVisible();
  });

  await test.step('her list shows where the quote is', async () => {
    await page.goto('/cliente/cargas?estado=requested');
    const row = page
      .getByRole('row')
      .filter({ has: page.locator(`a[href="/cliente/cargas/${loadId}"]`) });
    await expect(row).toContainText(clientLoadStateLabels.requested);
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
    await desk.goto('/logistica/cargas?etapa=toQuote');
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
    await expect(page.getByText(clientLoadStateLabels.searching).first()).toBeVisible();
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
    // L7: each trip opens its own screen (the one of the load is a click away from there).
    const row = desk
      .getByRole('row')
      .filter({ hasText: 'Monterrey → Guadalajara' })
      .filter({ hasText: tripStatusLabels.pending_assignment });
    await expect(row.first()).toBeVisible();
    await desk.close();

    const { data: trip } = await logistics.from('trips').select('id').eq('load_id', loadId);
    await page.goto(`/cliente/viajes/${trip?.[0]?.id ?? ''}`);
    await expect(page.getByText('$20,000').first()).toBeVisible();
    await expect(page.getByText('$18,000')).toHaveCount(0);
    // No truck yet (N5): she reads so, and still who took the trip.
    const truck = page.getByTestId('assigned-truck');
    await expect(truck).toContainText(assignedTruckCopy.none);
    await expect(truck).toContainText('José Sánchez Medina');
    await expect(truck).toContainText(offersCopy.verification.approved);

    // N2: the manager of the contracted company reads the requirements and the
    // notes, and neither the declared value nor the tolls of the client.
    const manager = await browser.newPage();
    await signInOnWeb(manager, 'jose');
    await manager.goto(`/transportista/viajes/${trip?.[0]?.id ?? ''}`);
    await expect(manager.getByText('Botas y casco para entrar a la planta')).toBeVisible();
    await expect(manager.getByText(managerNotes)).toBeVisible();
    await expect(manager.getByText('$380,000')).toHaveCount(0);
    await expect(manager.getByText('Cobertura de robo total')).toHaveCount(0);
    await manager.close();
  });
});

test('Logística lands in its area, with the second factor and nothing of the admin', async ({
  page,
}) => {
  await signInOnWeb(page, 'logistica');
  await expect(page).toHaveURL(/\/logistica$/u);
  // Inicio (L12) is the board; the loads, with both prices, are in Cargas (L4).
  await expect(
    page.getByRole('heading', { name: logisticsHomeCopy.title, level: 1 }),
  ).toBeVisible();
  await page.goto('/logistica/cargas');
  await expect(
    page.getByRole('heading', { name: logisticsLoadsCopy.title, level: 1 }),
  ).toBeVisible();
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
  for (const table of ['documents', 'companies', 'audit_log', 'freight_ledgers'] as const) {
    const { data } = await logistics.from(table).select('id').limit(1);
    expect(data ?? [], table).toEqual([]);
  }
  expect((await logistics.rpc('admin_freight_ledger')).error?.code).toBe('42501');
  // L7 (L-D8): the trip chat of a brokered load is readable, never a negotiation
  // nor the carrier's internal chat.
  const { data: chats } = await logistics.from('conversations').select('kind');
  expect((chats ?? []).every((chat) => chat.kind === 'trip')).toBe(true);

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
