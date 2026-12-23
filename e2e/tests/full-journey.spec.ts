import { expect, test } from '@playwright/test';
import {
  adminPanelCopy,
  brokeredCopy,
  clientLoadStateLabels,
  carrierLoadsCopy,
  carrierWebCopy,
  freightCopy,
  loadCorrectionsCopy,
  loadsCopy,
  logisticsFinanceCopy,
  type TripEventType,
} from '@transport/shared';

import {
  addEvidencePhoto,
  assignTrip,
  confirmTripCoverage,
  findTrip,
  makeOffer,
  minimumPhotos,
  recordTripEvent,
  signInAs,
  type Client,
} from '../support/actors';
import { hoursFromNow, toDateTimeLocal } from '../support/data';
import { ids, places } from '../support/demo';
import { createClientEmployee, principal } from '../support/employees';
import { confirmDialog, fillLoadUnit, signInOnWeb, waitForHydration } from '../support/web';

// The closeout of wave N (N11): one load from the client's employee to the
// last SPEI, through every block of the wave. Each screen has its own spec
// (client-team, correct-load, load-matching, cargo-insurance, ratings,
// logistics-payments); here the point is that they work one after the other
// on the same load, so what those specs already click goes through the same
// RPCs. What no other spec does is on screen: the employee sends, corrects
// and accepts, the carrier chooses a unit, and Logística pays the carrier.

const lf = loadsCopy.form;
const b = brokeredCopy.shipper;
const m = logisticsFinanceCopy.movements;
const pay = freightCopy.admin;
const run = Date.now();
const employee = {
  fullName: 'Marta Cantú Leal',
  email: `marta.e2e.${run}@demo.test`,
  password: 'Prueba1234',
};

/** When the load was published, as a carrier reads it; null if it did not reach them. */
async function publishedFor(carrier: Client, loadId: string): Promise<string | null> {
  const { data, error } = await carrier.from('loads').select('published_at').eq('id', loadId);
  if (error) throw new Error(error.message);
  return data[0]?.published_at ?? null;
}

test('one load from the employee of the client to the payment of the carrier', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const desk = await principal();
  const sofia = await signInAs('sofia');
  const hector = await signInAs('hector');
  const jorge = await signInAs('jorge');
  let marta!: Client;
  let loadId = '';
  let publishedAt = '';
  let tripId = '';

  await test.step('an employee of the client sends a load to Logística', async () => {
    marta = await createClientEmployee(sofia, {
      ...employee,
      permissions: ['loads.view', 'loads.send', 'quotes.respond', 'trips.view', 'trips.manage'],
    });
    await signInOnWeb(page, { email: employee.email, password: employee.password });
    await page.goto('/cliente/cargas/nueva');
    const streets = page.getByRole('textbox', { name: lf.street });
    await page.locator('#field-origin').selectOption({ label: 'Monterrey, Nuevo León' });
    await streets.nth(0).fill('Av. Constitución 400, Centro');
    await page.locator('#field-destination').selectOption({ label: 'Guadalajara, Jalisco' });
    await streets.nth(1).fill('Av. Vallarta 3000, Vallarta Poniente');
    await page.getByLabel(lf.pickupStart).fill(toDateTimeLocal(hoursFromNow(24)));
    await page.getByLabel(lf.pickupEnd).fill(toDateTimeLocal(hoursFromNow(30)));
    await page.getByLabel(lf.deliveryStart).fill(toDateTimeLocal(hoursFromNow(44)));
    await page.getByLabel(lf.deliveryEnd).fill(toDateTimeLocal(hoursFromNow(56)));
    await page.getByLabel(lf.cargoType).selectOption('perishable');
    await page.getByLabel(lf.description).fill('Película plástica en cámara fría');
    await page.getByLabel(lf.weightKg).fill('12000');
    await fillLoadUnit(page, {
      truck: 'fifth_wheel',
      body: 'refrigerated',
      feet: 53,
      axles: 'any',
      declaredValue: '500000',
    });
    await page.getByRole('button', { name: b.submit }).click();
    await expect(page).toHaveURL(/\/cliente\/cargas\/[0-9a-f-]{36}$/u);
    loadId = page.url().split('/').at(-1) ?? '';
    await expect(page.getByText(clientLoadStateLabels.requested).first()).toBeVisible();
  });

  // As the screen does: the price is for the version of the load it read (N10).
  const quote = async (clientCents: number, carrierCents: number) => {
    const { data } = await marta.rpc('client_loads');
    const revision = data?.find((load) => load.id === loadId)?.revision;
    const { error } = await desk.rpc('admin_quote_brokered_load', {
      p_load_id: loadId,
      p_client_price_cents: clientCents,
      p_carrier_price_cents: carrierCents,
      p_revision: revision,
    });
    expect(error).toBeNull();
  };

  await test.step('Logística quotes it; the employee corrects the weight and loses that price', async () => {
    await quote(4_000_000, 3_500_000);
    await page.goto(`/cliente/cargas/${loadId}`);
    await expect(page.getByRole('button', { name: b.approve('$40,000') })).toBeVisible();
    await page.getByRole('link', { name: loadsCopy.detail.edit, exact: true }).click();
    const weight = page.getByLabel(lf.weightKg);
    await waitForHydration(weight);
    await weight.fill('18000');
    await page.getByRole('button', { name: lf.saveChanges }).click();
    await confirmDialog(page, loadCorrectionsCopy.client.confirm);
    await expect(page).toHaveURL(new RegExp(`/cliente/cargas/${loadId}$`, 'u'));
    await expect(page.getByText(clientLoadStateLabels.requested).first()).toBeVisible();
    await expect(page.getByText('$40,000')).toHaveCount(0);
    // Not published: no carrier has it, not even one whose unit fits.
    expect(await publishedFor(hector, loadId)).toBeNull();
  });

  await test.step('Logística quotes it again and the employee accepts the new price', async () => {
    await quote(4_600_000, 4_000_000);
    await page.reload();
    await page.getByRole('button', { name: b.approve('$46,000') }).click();
    await expect(page.getByText(clientLoadStateLabels.searching).first()).toBeVisible();
  });

  await test.step('only the carrier with a refrigerated trailer of 53 ft reads it', async () => {
    publishedAt = (await publishedFor(hector, loadId)) ?? '';
    expect(publishedAt).not.toBe('');
    expect(await publishedFor(await signInAs('carmen'), loadId)).toBeNull();
    expect(await publishedFor(await signInAs('jose'), loadId)).toBeNull();
  });

  await test.step('Héctor may name the trailer that fits, not his torton', async () => {
    const context = await browser.newContext({
      locale: 'es-MX',
      timezoneId: 'America/Mexico_City',
    });
    const carrier = await context.newPage();
    await signInOnWeb(carrier, 'hector');
    await carrier.goto(`/transportista/cargas/${loadId}`);
    await carrier.getByText(carrierLoadsCopy.actions.negotiate, { exact: true }).click();
    const unit = carrier.getByRole('alertdialog').getByLabel(carrierWebCopy.offer.unitField);
    await expect(unit.locator(`option[value="${ids.reefer}"]`)).toHaveCount(1);
    await expect(unit.locator(`option[value="${ids.torton}"]`)).toHaveCount(0);
    await context.close();
    // The server says the same to whoever calls it without the form.
    await expect(
      makeOffer(hector, { loadId, amountCents: 4_000_000, vehicleId: ids.torton, publishedAt }),
    ).rejects.toThrow('vehicle does not match the load');
  });

  await test.step('his offer wins the load and the employee sees it assigned', async () => {
    const offerId = await makeOffer(hector, {
      loadId,
      amountCents: 4_000_000,
      vehicleId: ids.reefer,
      publishedAt,
    });
    const accepted = await desk.rpc('accept_offer', { p_offer_id: offerId });
    expect(accepted.error).toBeNull();
    tripId = (await findTrip(hector, { loadId })).id;
    await assignTrip(hector, {
      tripId,
      vehicleId: ids.reefer,
      operatorId: ids.raulOperator,
    });
    await page.reload();
    await expect(page.getByText(clientLoadStateLabels.assigned).first()).toBeVisible();
  });

  await test.step('it leaves once Logística confirms the coverage, and is delivered', async () => {
    const raul = await signInAs('raul');
    const event = (name: TripEventType, at: { lat: number; lng: number }, receivedBy?: string) =>
      recordTripEvent(raul, { tripId, event: name, at, receivedBy });
    const photos = async (stage: 'pickup' | 'delivery', at: { lat: number; lng: number }) => {
      const count = await minimumPhotos(raul, stage);
      for (let i = 0; i < count; i += 1) await addEvidencePhoto(raul, { tripId, stage, at });
    };
    const [origin, destination] = [places.monterrey, places.guadalajaraDelivery];
    await expect(event('departed', origin)).rejects.toThrow('cargo_insurance_confirmation');
    await confirmTripCoverage(tripId);
    await event('departed', origin);
    await event('arrived_at_pickup', origin);
    await event('loading_started', origin);
    await photos('pickup', origin);
    await event('loading_finished', origin);
    await event('arrived_at_delivery', destination);
    await event('unloading_started', destination);
    await photos('delivery', destination);
    await event('unloading_finished', destination, 'Laura Mena (almacén)');
    expect((await findTrip(marta, { tripId })).status).toBe('delivered');
  });

  await test.step('each one rates who they worked with', async () => {
    const rate = async (rater: Client, subject: 'carrier' | 'coordinator' | 'operator') => {
      const options = await rater.rpc('trip_rating_options', { p_trip_id: tripId });
      const option = options.data?.find((o) => o.subject === subject);
      expect(option?.can_rate).toBe(true);
      const rated = await rater.rpc('rate_trip', {
        p_trip_id: tripId,
        p_subject: subject,
        p_subject_id: option?.subject_id ?? '',
        p_stars: 5,
        p_comment: `${subject} ${run}`,
      });
      expect(rated.error).toBeNull();
    };
    await rate(marta, 'carrier');
    await rate(jorge, 'coordinator');
    await rate(hector, 'operator');
    // The rating of the client is of the company: its administrator does not rate again.
    const again = await sofia.rpc('trip_rating_options', { p_trip_id: tripId });
    expect(again.data).toMatchObject([{ subject: 'carrier', can_rate: false, stars: 5 }]);
    // Logística reads the client's, and none of the carrier's own.
    const { data } = await desk.from('trip_ratings').select('subject').eq('trip_id', tripId);
    expect(data).toEqual([{ subject: 'carrier' }]);
  });

  await test.step('Logística records the collection, and then the payment of the carrier', async () => {
    const context = await browser.newContext({
      locale: 'es-MX',
      timezoneId: 'America/Mexico_City',
    });
    const finance = await context.newPage();
    await signInOnWeb(finance, 'logistica');
    const record = async (
      direction: 'client_to_fulmis' | 'fulmis_to_carrier',
      reference: string,
    ) => {
      await finance.goto(`/logistica/finanzas?vista=cobros&buscar=${tripId}`);
      const row = finance.getByTestId(`movement-${direction}-${tripId}`);
      const owed = (await row.getByTestId('movement-owed').innerText()).replace(/[^\d.]/gu, '');
      await row.getByText(m.openForm[direction], { exact: true }).click();
      await row.getByLabel(pay.paymentAmount).fill(owed);
      await row.getByLabel(pay.speiReference).fill(reference);
      await row.getByRole('button', { name: pay.save }).click();
      await confirmDialog(finance, adminPanelCopy.confirm.recordPayment.confirm);
      await expect(finance.getByText(m.saved)).toBeVisible();
      await expect(finance.getByTestId(`recorded-${reference}`)).toBeVisible();
      await expect(row).toHaveCount(0);
    };
    await finance.goto(`/logistica/finanzas?vista=cobros&buscar=${tripId}`);
    await expect(finance.getByTestId(`movement-client_to_fulmis-${tripId}`)).toBeVisible();
    // The carrier is paid after the client pays, not before.
    await expect(finance.getByTestId(`movement-fulmis_to_carrier-${tripId}`)).toHaveCount(0);
    await record('client_to_fulmis', `N11C${run}`);
    await record('fulmis_to_carrier', `N11P${run}`);
    await context.close();
  });

  await test.step('the administrator and the Gerente read it paid; the employee reads no money', async () => {
    const client = await sofia.rpc('shipper_freight_ledger');
    expect(client.data?.find((row) => row.trip_id === tripId)).toMatchObject({
      status: 'paid',
      paid_cents: 4_600_000,
    });
    const carrier = await jorge.rpc('carrier_freight_ledger');
    expect(carrier.data?.find((row) => row.trip_id === tripId)).toMatchObject({
      status: 'paid',
    });
    const employeeLedger = await marta.rpc('shipper_freight_ledger');
    expect(employeeLedger.data ?? []).toEqual([]);
  });
});
