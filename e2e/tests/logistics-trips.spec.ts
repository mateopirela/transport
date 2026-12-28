import { expect, test } from '@playwright/test';
import {
  incidentKindLabels,
  logisticsTripsCopy,
  notificationsInboxCopy,
  tripCancelCopy,
  tripStatusLabels,
} from '@transport/shared';

import { assignTrip, findTrip, makeOffer, signInAs, signInAsStaff } from '../support/actors';
import { hoursFromNow } from '../support/data';
import { ids } from '../support/demo';
import { signInOnWeb } from '../support/web';

// Viajes de Logística (L7, L-D1, L-D3, L-D8). A client's load goes through
// Logística to a carrier and becomes a trip; then:
//   * Logística follows it in its list, with the follow-up of incidents and
//     the general map, and opens the trip (carrier, unit, timeline, closing
//     list);
//   * the client reports an incident: Logística is told, sees it and writes
//     in the chat of the trip, which tells the client and the carrier that
//     Logística can read it (L-D8);
//   * Logística cancels the trip with a reason before it is in transit (L-D3).
// The cancellation and the chat are the principal's here; what an employee
// may and may not do is in the pgTAP suite 102.

const c = logisticsTripsCopy;
const marker = `L7 ${Date.now()}`;
const route = 'Monterrey → Guadalajara';

function payload() {
  return {
    origin: {
      address: 'Av. Constitución 400, Centro',
      city: 'Monterrey',
      state: 'Nuevo León',
      lat: 25.6866,
      lng: -100.3161,
    },
    destination: {
      address: 'Av. Vallarta 3000, Vallarta Poniente',
      city: 'Guadalajara',
      state: 'Jalisco',
      lat: 20.6736,
      lng: -103.3927,
    },
    pickupWindow: { start: hoursFromNow(72).toISOString(), end: hoursFromNow(78).toISOString() },
    deliveryWindow: { start: hoursFromNow(96).toISOString(), end: hoursFromNow(102).toISOString() },
    cargoType: 'palletized',
    description: `Empaques en tarimas (${marker})`,
    weightKg: 9000,
    unitType: 'dry_van',
    specialRequirements: [],
    proposedPriceCents: 2_000_000,
  };
}

test('Logística follows a trip, writes in its chat on an incident and cancels it', async ({
  page,
  browser,
}) => {
  let tripId = '';
  await test.step('a client load becomes a trip through Logística (by the same RPCs as the web)', async () => {
    const sofia = await signInAs('sofia');
    const desk = await signInAsStaff('logistica');
    const jose = await signInAs('jose');
    const requested = await sofia.rpc('request_brokered_load', { p_load: payload() });
    expect(requested.error).toBeNull();
    const loadId = requested.data as string;
    const quoted = await desk.rpc('admin_quote_brokered_load', {
      p_load_id: loadId,
      p_client_price_cents: 2_000_000,
      p_carrier_price_cents: 1_800_000,
    });
    expect(quoted.error).toBeNull();
    const approved = await sofia.rpc('approve_brokered_quote', {
      p_load_id: loadId,
      p_client_price_cents: 2_000_000,
    });
    expect(approved.error).toBeNull();
    const offerId = await makeOffer(jose, {
      loadId,
      amountCents: 1_800_000,
      vehicleId: ids.jsmUnit,
    });
    const accepted = await desk.rpc('accept_offer', { p_offer_id: offerId });
    expect(accepted.error).toBeNull();
    tripId = (await findTrip(desk, { loadId })).id;
    await assignTrip(jose, { tripId, vehicleId: ids.jsmUnit, operatorId: ids.joseOperator });
    expect((await findTrip(desk, { tripId })).status).toBe('assigned');
    // The client reports an incident on it, which Logística is told about.
    const incident = await sofia.rpc('report_incident', {
      p_trip_id: tripId,
      p_kind: 'delay',
      p_description: `Retraso en la caseta (${marker})`,
    });
    expect(incident.error).toBeNull();
  });

  await signInOnWeb(page, 'logistica');

  await test.step('the trip is in the list, with its open incident', async () => {
    await page.goto('/logistica/viajes');
    const row = page
      .getByRole('row')
      .filter({ hasText: route })
      .filter({ hasText: tripStatusLabels.assigned });
    await expect(row.first()).toContainText(c.openIncidents(1));
    await row.first().getByRole('link', { name: c.open }).click();
    await expect(page).toHaveURL(new RegExp(`/logistica/viajes/${tripId}$`, 'u'));
    await expect(page.getByRole('heading', { name: route, level: 1 })).toBeVisible();
  });

  await test.step('the trip shows who carries it, its incident and what is left to close', async () => {
    await expect(page.getByText(c.detail.assignment)).toBeVisible();
    await expect(page.getByText(incidentKindLabels.delay).first()).toBeVisible();
    await expect(page.getByText(`Retraso en la caseta (${marker})`).first()).toBeVisible();
    await expect(page.getByText(c.closure.notReady)).toBeVisible();
    await expect(page.getByText(c.closure.costsDone)).toBeVisible();
  });

  await test.step('the incident follow-up lists it and the map has no trip on the road', async () => {
    await page.goto('/logistica/viajes?vista=incidencias&estado=abiertas');
    await expect(page.getByText(`Retraso en la caseta (${marker})`)).toBeVisible();
    await page.goto('/logistica/viajes?vista=mapa');
    // Either no trip is on the road, or the list under the map says which are.
    await expect(page.getByText(c.map.empty).or(page.getByLabel(c.map.list))).toBeVisible();
  });

  await test.step('the incident reached its notices', async () => {
    await page.goto('/logistica/notificaciones');
    await expect(page.getByText(notificationsInboxCopy.nav).first()).toBeVisible();
    await expect(page.getByText(c.notices.incidentTitle).first()).toBeVisible();
  });

  const message = `Estamos al tanto (${marker})`;
  await test.step('Logística writes in the chat while the incident is open', async () => {
    await page.goto(`/logistica/viajes/${tripId}`);
    await page.getByLabel(c.chat.bodyLabel).fill(message);
    await page.getByRole('button', { name: c.chat.send }).click();
    await expect(page.getByText(c.chat.sent)).toBeVisible();
    await expect(page.getByText(message)).toBeVisible();
  });

  await test.step('the client reads it and is told that Logística reads the chat', async () => {
    const sofiaPage = await browser.newPage();
    await signInOnWeb(sofiaPage, 'sofia');
    await sofiaPage.goto(`/cliente/viajes/${tripId}`);
    await expect(sofiaPage.getByText(c.chatNotice.title)).toBeVisible();
    await expect(sofiaPage.getByText(message)).toBeVisible();
    await sofiaPage.close();
  });

  await test.step('Logística cancels the trip with a reason before it is in transit', async () => {
    await page.goto(`/logistica/viajes/${tripId}`);
    await page.getByText(tripCancelCopy.open, { exact: true }).click();
    await page.getByLabel(tripCancelCopy.reason).selectOption('carrier_request');
    await page.getByLabel(tripCancelCopy.notes).fill(`El transportista no puede (${marker})`);
    await page.getByRole('button', { name: tripCancelCopy.confirm }).click();
    await expect(page.getByText(tripStatusLabels.cancelled).first()).toBeVisible();
    await expect(page.getByText(`El transportista no puede (${marker})`).first()).toBeVisible();
    // A cancelled trip offers no more cancelling.
    await expect(page.getByText(tripCancelCopy.open, { exact: true })).toHaveCount(0);
  });
});

test('Logística has no chat of a negotiation and nobody else reads the trip', async () => {
  const desk = await signInAsStaff('logistica');
  const kinds = await desk.from('conversations').select('kind');
  expect(kinds.error).toBeNull();
  expect((kinds.data ?? []).every((row) => row.kind === 'trip')).toBe(true);

  // Another client's session reads no trip of a brokered load nor Logística's lists.
  const ana = await signInAs('ana');
  expect((await ana.rpc('logistics_trips')).error?.code).toBe('42501');
  expect((await ana.rpc('logistics_trip_map')).error?.code).toBe('42501');
  expect((await ana.rpc('logistics_incidents')).error?.code).toBe('42501');
});
