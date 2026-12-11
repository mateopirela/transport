import { expect, test } from '@playwright/test';
import {
  brokeredCopy,
  DIRECT_PUBLISHING_CLOSED,
  loadsCopy,
  secondFactorCopy,
} from '@transport/shared';

import { makeOffer, signInAs, signInAsStaff } from '../support/actors';
import { hoursFromNow, toDateTimeLocal } from '../support/data';
import { ids } from '../support/demo';
import { signInOnWeb } from '../support/web';

// Logística (W2, D39-E1): every load of a client goes through it.
//   1. Sofía keeps a load as a draft (it needs a price), sends it to
//      Transport from its screen, Logística quotes it, she accepts and the
//      load is published; José offers and Logística takes the offer, with the
//      RPCs of its own session (its screens come with W3).
//   2. Logística lands in its area with the second factor and opens nothing
//      of the admin's, and its session reads nothing that is not brokered.

const b = brokeredCopy;
const lf = loadsCopy.form;

test('a draft goes to Transport and Logística takes it to a contract', async ({ page }) => {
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

  const logistics = await signInAsStaff('logistica');
  await test.step('Logística quotes it: $20,000 to her, $18,000 to the carriers', async () => {
    const { data: notice } = await logistics
      .from('notifications')
      .select('type')
      .eq('data->>loadId', loadId);
    expect(notice).toEqual([{ type: 'brokered_load_requested' }]);
    const { error } = await logistics.rpc('admin_quote_brokered_load', {
      p_load_id: loadId,
      p_client_price_cents: 2_000_000,
      p_carrier_price_cents: 1_800_000,
    });
    expect(error).toBeNull();
  });

  await test.step('Sofía accepts her price, which publishes the load', async () => {
    await page.reload();
    await page.getByRole('button', { name: b.shipper.approve('$20,000') }).click();
    await expect(page.getByText(b.shipper.stage.searching).first()).toBeVisible();
    await expect(page.getByText('$18,000')).toHaveCount(0);
  });

  await test.step('José offers the rate and Logística takes it', async () => {
    const jose = await signInAs('jose');
    const offerId = await makeOffer(jose, {
      loadId,
      amountCents: 1_800_000,
      vehicleId: ids.jsmUnit,
    });
    const { data: tripId, error } = await logistics.rpc('accept_offer', { p_offer_id: offerId });
    expect(error).toBeNull();
    const { data: trip } = await logistics
      .from('trips')
      .select('load_id')
      .eq('id', tripId ?? '');
    expect(trip).toEqual([{ load_id: loadId }]);
    await page.goto(`/cliente/viajes/${tripId}`);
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
