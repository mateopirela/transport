import { expect, test, type Page } from '@playwright/test';
import {
  adminPanelCopy,
  brokeredCopy,
  logisticsCopy,
  logisticsFinanceCopy,
  logisticsTripsCopy,
  notificationsInboxCopy,
  type LogisticsPermission,
  tripStatusLabels,
} from '@transport/shared';

import {
  addEvidencePhoto,
  assignTrip,
  counterOffer,
  makeOffer,
  minimumPhotos,
  pendingShipperOffer,
  recordTripEvent,
  signInAs,
  type Client,
} from '../support/actors';
import { hoursFromNow, toDateInput } from '../support/data';
import { ids, places } from '../support/demo';
import { createEmployee, lettersFor, principal, setPermissions } from '../support/employees';
import { confirmDialog, passSecondFactorOnWeb, signInOnWeb } from '../support/web';

// L14 · The demonstration JP asked for, end to end, and the permission matrix
// employee by employee.
//
//   1. The journey: a client sends a load; Logística is told and quotes it; the
//      client accepts and the load is published; a carrier offers, Logística
//      negotiates and contracts; the coordinator of the carrier assigns unit and
//      operator; Logística follows the trip, with its evidence; the delivery
//      closes the numbers (income, costs and margin) in Finanzas. On the way,
//      each party sees only what the confidentiality matrix (§1.2) gives it.
//   2. The matrix: four employees with the keys of a real job (loads, trips,
//      the directory, none) open exactly their tabs on the web, the server
//      refuses the rest of the routes, and the margin is a figure only for the
//      principal and for whoever the principal gives `margin.view`.
//
// The client's form, the quote screens and each tab have their own specs; here
// the actors move through the web where the screen is the point (the quote,
// the answer to an offer, the follow-up, Finanzas) and through the RPCs of the
// app where the actor uses the phone (the carrier and the operator).

const b = brokeredCopy;
const tabs = logisticsCopy.tabs;
const tc = logisticsTripsCopy;
const fc = logisticsFinanceCopy;
const run = Date.now();
const marker = `L14 ${run}`;

const CLIENT_PRICE = 2_200_000;
const PUBLISHED_RATE = 1_950_000;
const FINAL_RATE = 1_960_000;
const TRIP_COST = 150_000;

test.describe.configure({ mode: 'serial' });

/** Shared by the two tests: the journey leaves a brokered load and its trip for the matrix. */
const journey = { loadId: '', tripId: '' };

function payload() {
  return {
    origin: {
      address: 'Av. Constitución 600, Centro',
      city: 'Monterrey',
      state: 'Nuevo León',
      lat: 25.6866,
      lng: -100.3161,
    },
    destination: {
      address: 'Av. Vallarta 3200, Vallarta Poniente',
      city: 'Guadalajara',
      state: 'Jalisco',
      lat: 20.6736,
      lng: -103.3927,
    },
    pickupWindow: { start: hoursFromNow(72).toISOString(), end: hoursFromNow(78).toISOString() },
    deliveryWindow: { start: hoursFromNow(96).toISOString(), end: hoursFromNow(102).toISOString() },
    cargoType: 'palletized',
    description: `Lácteos refrigerados (${marker})`,
    weightKg: 12000,
    unitType: 'refrigerated',
    specialRequirements: [],
    proposedPriceCents: 2_300_000,
  };
}

test('the journey: from the client who sends a load to the margin of the delivered trip', async ({
  page,
  browser,
}) => {
  const sofia = await signInAs('sofia');
  const hector = await signInAs('hector');
  const raul = await signInAs('raul');
  const desk = await principal();

  await test.step('the client sends a load to Transport', async () => {
    const requested = await sofia.rpc('request_brokered_load', { p_load: payload() });
    expect(requested.error).toBeNull();
    journey.loadId = requested.data as string;
    await signInOnWeb(page, 'sofia');
    await page.goto(`/cliente/cargas/${journey.loadId}`);
    await expect(page.getByText(b.shipper.stage.requested).first()).toBeVisible();
  });

  const logistics = await browser.newPage();

  await test.step('Logística is told, opens the load from the notice and quotes it', async () => {
    const { data: notice } = await desk
      .from('notifications')
      .select('type')
      .eq('data->>loadId', journey.loadId);
    expect(notice).toEqual([{ type: 'brokered_load_requested' }]);
    await signInOnWeb(logistics, 'logistica');
    await logistics.goto('/logistica/notificaciones');
    await logistics.getByRole('button', { name: notificationsInboxCopy.open }).first().click();
    await expect(logistics).toHaveURL(new RegExp(`/logistica/cargas/${journey.loadId}$`, 'u'));
    const quote = logistics.getByTestId('brokered-quote');
    await quote.getByLabel(b.admin.clientPrice).fill('22000');
    await quote.getByLabel(b.admin.carrierPrice).fill('19500');
    await quote.getByRole('button', { name: b.admin.quote }).click();
    await confirmDialog(logistics, adminPanelCopy.confirm.quote.confirm);
    await expect(logistics.getByText(b.admin.saved)).toBeVisible();
    await expect(logistics.getByText(b.admin.stage.waitingClient).first()).toBeVisible();
  });

  await test.step('the client accepts her price and the load is published, without the rate', async () => {
    await page.reload();
    await page.getByRole('button', { name: b.shipper.approve('$22,000') }).click();
    await expect(page.getByText(b.shipper.stage.searching).first()).toBeVisible();
    await expect(page.getByText('$19,500')).toHaveCount(0);
  });

  let offerId = '';
  await test.step('the carrier offers; Logística counters; the carrier counters; Logística contracts', async () => {
    offerId = await makeOffer(hector, {
      loadId: journey.loadId,
      amountCents: 2_050_000,
      vehicleId: ids.reefer,
    });
    await logistics.reload();
    const row = logistics.getByTestId(`brokered-offer-${offerId}`);
    await expect(row).toContainText('$20,500');
    await row.getByText(b.admin.counter, { exact: true }).click();
    await row.getByLabel(b.admin.counterAmount).fill('19800');
    await row.getByRole('button', { name: b.admin.send }).click();
    await confirmDialog(logistics, adminPanelCopy.confirm.counterBrokeredOffer.confirm);
    await expect(logistics.getByRole('row').filter({ hasText: '$19,800' })).toBeVisible();

    const second = await counterOffer(
      hector,
      await pendingShipperOffer(hector, journey.loadId),
      FINAL_RATE,
    );
    await logistics.reload();
    await logistics
      .getByTestId(`brokered-offer-${second}`)
      .getByRole('button', { name: b.admin.accept, exact: true })
      .click();
    await confirmDialog(logistics, adminPanelCopy.confirm.acceptBrokeredOffer.confirm);
    // The margin: the price of the client less what was agreed with the carrier.
    await expect(logistics.getByTestId('brokered-margin')).toHaveText('$2,400');
    await expect(logistics.getByTestId('brokered-trip')).toContainText(
      tripStatusLabels.pending_assignment,
    );
    const trip = await desk.from('trips').select('id').eq('load_id', journey.loadId).single();
    expect(trip.error).toBeNull();
    journey.tripId = trip.data?.id ?? '';
  });

  await test.step('the coordinator of the carrier assigns unit and operator', async () => {
    await assignTrip(hector, {
      tripId: journey.tripId,
      vehicleId: ids.reefer,
      operatorId: ids.raulOperator,
    });
    await logistics.goto('/logistica/viajes');
    const row = logistics
      .getByRole('row')
      .filter({ hasText: 'Monterrey → Guadalajara' })
      .filter({ hasText: tripStatusLabels.assigned });
    await row.first().getByRole('link', { name: tc.open }).click();
    await expect(logistics).toHaveURL(new RegExp(`/logistica/viajes/${journey.tripId}$`, 'u'));
    await expect(logistics.getByText(tc.detail.assignment)).toBeVisible();
    await expect(logistics.getByText('Raúl Méndez').first()).toBeVisible();
  });

  await test.step('the operator loads and leaves; Logística sees the trip on the road with its photos', async () => {
    const trip = journey.tripId;
    await recordTripEvent(raul, { tripId: trip, event: 'departed', at: places.monterrey });
    await recordTripEvent(raul, { tripId: trip, event: 'arrived_at_pickup', at: places.monterrey });
    await recordTripEvent(raul, { tripId: trip, event: 'loading_started', at: places.monterrey });
    const pickup = await minimumPhotos(raul, 'pickup');
    for (let i = 0; i < pickup; i += 1) {
      await addEvidencePhoto(raul, { tripId: trip, stage: 'pickup', at: places.monterrey });
    }
    await recordTripEvent(raul, { tripId: trip, event: 'loading_finished', at: places.monterrey });
    await logistics.goto(`/logistica/viajes/${trip}`);
    await expect(logistics.getByText(tripStatusLabels.in_transit).first()).toBeVisible();
    await expect(logistics.getByRole('link', { name: tc.detail.evidenceOpen })).toHaveCount(pickup);
    await expect(logistics.getByText(tc.closure.costsDone)).toBeVisible();
  });

  await test.step('the client follows the trip at her price, never at the carrier rate', async () => {
    await page.goto(`/cliente/viajes/${journey.tripId}`);
    await expect(page.getByText('$22,000').first()).toBeVisible();
    await expect(page.getByText('$19,600')).toHaveCount(0);
    await expect(page.getByText('$19,500')).toHaveCount(0);
  });

  await test.step('the delivery is recorded with its photos and the receiver', async () => {
    const trip = journey.tripId;
    await recordTripEvent(raul, {
      tripId: trip,
      event: 'arrived_at_delivery',
      at: places.guadalajaraDelivery,
    });
    const started = await raul.rpc('record_trip_event', {
      p_trip_id: trip,
      p_event_type: 'unloading_started',
      p_occurred_at: new Date().toISOString(),
      p_latitude: places.guadalajaraDelivery.lat,
      p_longitude: places.guadalajaraDelivery.lng,
      p_estimated_unload_end_at: new Date(Date.now() + 3_600_000).toISOString(),
      p_client_event_id: crypto.randomUUID(),
    });
    expect(started.error).toBeNull();
    const delivery = await minimumPhotos(raul, 'delivery');
    for (let i = 0; i < delivery; i += 1) {
      await addEvidencePhoto(raul, {
        tripId: trip,
        stage: 'delivery',
        at: places.guadalajaraDelivery,
      });
    }
    await recordTripEvent(raul, {
      tripId: trip,
      event: 'unloading_finished',
      at: places.guadalajaraDelivery,
      receivedBy: 'Recepción L14',
    });
    await logistics.goto(`/logistica/viajes/${trip}`);
    await expect(logistics.getByText(tripStatusLabels.delivered).first()).toBeVisible();
    await expect(logistics.getByText(tc.detail.receivedBy('Recepción L14')).first()).toBeVisible();
  });

  await test.step('Logística records the cost of the trip and Finanzas gives income, costs and margin', async () => {
    const day = today();
    const added = await desk.rpc('logistics_add_expense', {
      p_spent_on: day,
      p_amount_cents: TRIP_COST,
      p_kind: 'fuel',
      p_description: `Diésel del viaje (${marker})`,
      p_trip_id: journey.tripId,
    });
    expect(added.error).toBeNull();
    const from = `${day.slice(0, 8)}01`;
    const to = toDateInput(new Date(Date.now() + 86_400_000));
    const margins = await desk.rpc('logistics_finance_trip_margins', { p_from: from, p_to: to });
    expect(margins.error).toBeNull();
    const mine = margins.data?.find((row) => row.trip_id === journey.tripId);
    expect(mine).toMatchObject({
      revenue_cents: CLIENT_PRICE,
      carrier_cost_cents: FINAL_RATE,
      trip_expenses_cents: TRIP_COST,
      margin_cents: CLIENT_PRICE - FINAL_RATE - TRIP_COST,
    });
    await logistics.goto('/logistica/finanzas?vista=rentabilidad');
    await expect(logistics.getByRole('heading', { name: fc.profitability.title })).toBeVisible();
    const row = logistics.getByRole('row').filter({ hasText: '$22,000' }).first();
    await expect(row).toContainText('$19,600');
    await expect(row).toContainText('$1,500');
    await expect(row).toContainText('$900');
    // The checklist of the trip has its freight since the contract.
    await logistics.goto(`/logistica/viajes/${journey.tripId}`);
    await expect(logistics.getByText(tc.closure.costsDone)).toBeVisible();
  });

  await test.step('each party reads only what is its own (matrix of confidentiality)', async () => {
    expect(PUBLISHED_RATE).toBeLessThan(FINAL_RATE);
    // The client reads her price and no offer nor rate of the carriers.
    const price = await sofia
      .from('load_client_prices')
      .select('load_id')
      .eq('load_id', journey.loadId);
    expect(price.data).toHaveLength(1);
    expect((await sofia.from('offers').select('id').eq('load_id', journey.loadId)).data).toEqual(
      [],
    );
    // The carrier reads its offers and never the price of the client.
    expect(
      (await hector.from('load_client_prices').select('load_id').eq('load_id', journey.loadId))
        .data,
    ).toEqual([]);
    expect(
      (await hector.from('offers').select('id').eq('load_id', journey.loadId)).data?.length,
    ).toBeGreaterThan(0);
    // Nobody else of the platform opens Logística's numbers.
    for (const client of [sofia, hector, raul]) {
      expect(
        (await client.rpc('logistics_finance_trip_margins', { p_from: today(), p_to: today() }))
          .error?.code,
      ).toBe('42501');
      expect((await client.rpc('logistics_loads')).error?.code).toBe('42501');
    }
    await logistics.close();
  });
});

/** Today in Mexico City, the day Finanzas keeps its books by. */
function today(): string {
  return toDateInput(new Date());
}

/** The calls the matrix makes as an employee; each answers 42501 when a key is missing. */
const calls = {
  logistics_loads: (c: Client) => c.rpc('logistics_loads'),
  logistics_trips: (c: Client) => c.rpc('logistics_trips'),
  logistics_directory_list: (c: Client) => c.rpc('logistics_directory_list'),
  logistics_home: (c: Client) => c.rpc('logistics_home'),
  logistics_team: (c: Client) => c.rpc('logistics_team'),
  logistics_min_margin: (c: Client) => c.rpc('logistics_min_margin'),
  logistics_payment_inbox: (c: Client) => c.rpc('logistics_payment_inbox'),
  logistics_finance_accrual: (c: Client) =>
    c.rpc('logistics_finance_accrual', { p_from: today(), p_to: today() }),
  logistics_finance_trip_margins: (c: Client) =>
    c.rpc('logistics_finance_trip_margins', { p_from: today(), p_to: today() }),
} satisfies Record<string, (c: Client) => PromiseLike<{ error: { code?: string } | null }>>;

interface Profile {
  name: string;
  email: string;
  phone: string;
  permissions: readonly LogisticsPermission[];
  /** The tabs they open, and the ones they do not (L-D1). */
  opens: readonly string[];
  closed: readonly string[];
}

const paths: Record<string, string> = {
  [tabs.home]: '/logistica',
  [tabs.loads]: '/logistica/cargas',
  [tabs.trips]: '/logistica/viajes',
  [tabs.directory]: '/logistica/directorio',
  [tabs.finance]: '/logistica/finanzas',
  [tabs.team]: '/logistica/equipo',
  [notificationsInboxCopy.nav]: '/logistica/notificaciones',
};

const profiles: Profile[] = [
  {
    name: lettersFor(run, 'Elisa Cargas'),
    email: `elisa.e2e.${run}@demo.test`,
    phone: '+528155550191',
    permissions: [
      'home.view',
      'loads.view',
      'loads.quote',
      'loads.publish',
      'loads.assign',
      'notifications.view',
    ],
    opens: [tabs.home, tabs.loads, notificationsInboxCopy.nav],
    closed: [tabs.trips, tabs.directory, tabs.finance, tabs.team],
  },
  {
    name: lettersFor(run, 'Hugo Viajes'),
    email: `hugo.e2e.${run}@demo.test`,
    phone: '+528155550192',
    permissions: ['trips.view', 'trips.chats', 'notifications.view'],
    opens: [tabs.trips, notificationsInboxCopy.nav],
    closed: [tabs.loads, tabs.directory, tabs.finance, tabs.team],
  },
  {
    name: lettersFor(run, 'Dora Directorio'),
    email: `dora.e2e.${run}@demo.test`,
    phone: '+528155550193',
    permissions: ['directory.view', 'directory.verify', 'directory.invite'],
    opens: [tabs.directory],
    closed: [tabs.loads, tabs.trips, tabs.finance, tabs.team],
  },
  {
    name: lettersFor(run, 'Nora Sinllaves'),
    email: `nora.e2e.${run}@demo.test`,
    phone: '+528155550194',
    permissions: [],
    opens: [],
    closed: [tabs.loads, tabs.trips, tabs.directory, tabs.finance, tabs.team],
  },
];

async function signInEmployee(
  page: Page,
  who: { email: string; password: string; totpKey: string },
) {
  await signInOnWeb(page, { email: who.email, password: who.password });
  await passSecondFactorOnWeb(page, who.totpKey);
}

test('the matrix, employee by employee: tabs, routes, figures and what is never delegated', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const staff = await Promise.all(
    profiles.map(async (profile) => ({
      profile,
      employee: await createEmployee({
        fullName: profile.name,
        email: profile.email,
        phone: profile.phone,
        permissions: profile.permissions,
      }),
    })),
  );

  for (const { profile, employee } of staff) {
    await test.step(`${profile.name}: opens ${profile.opens.join(', ') || 'nothing'} on the web`, async () => {
      const context = await browser.newContext({
        locale: 'es-MX',
        timezoneId: 'America/Mexico_City',
      });
      const page = await context.newPage();
      await signInEmployee(page, employee);
      await page.goto('/logistica');
      if (profile.permissions.length === 0) {
        await expect(page.getByText(logisticsCopy.noAccess.title)).toBeVisible();
      }
      for (const label of profile.opens) {
        await expect(
          page.getByRole('link', { name: new RegExp(`^${label}`, 'u') }).first(),
        ).toBeVisible();
      }
      for (const label of profile.closed) {
        await expect(page.getByRole('link', { name: new RegExp(`^${label}`, 'u') })).toHaveCount(0);
        // Hidden is not enough: the server refuses the route too.
        const path = paths[label] ?? '/logistica';
        await page.goto(path);
        // They land on the first tab they do open (or on the notice that they have none).
        if (profile.permissions.length === 0) {
          // Without a key the layout answers every route with the notice, and no data.
          await expect(page.getByText(logisticsCopy.noAccess.title)).toBeVisible();
          continue;
        }
        await expect
          .poll(() => new URL(page.url()).pathname, { message: `${profile.name} on ${path}` })
          .not.toBe(path);
      }
      for (const label of profile.opens) {
        const path = paths[label] ?? '/logistica';
        await page.goto(path);
        await expect(page).toHaveURL(new RegExp(`${path}$`, 'u'));
      }
      await context.close();
    });
  }

  const [loadsStaff, tripsStaff, directoryStaff, noneStaff] = staff.map((s) => s.employee) as [
    (typeof staff)[number]['employee'],
    (typeof staff)[number]['employee'],
    (typeof staff)[number]['employee'],
    (typeof staff)[number]['employee'],
  ];

  const code = async (client: Client, name: keyof typeof calls) =>
    (await calls[name](client)).error?.code;

  await test.step('what each key opens in the server, and the rest answers 42501', async () => {
    expect(await code(loadsStaff.client, 'logistics_loads')).toBeUndefined();
    expect(await code(loadsStaff.client, 'logistics_trips')).toBe('42501');
    expect(await code(loadsStaff.client, 'logistics_directory_list')).toBe('42501');
    expect(await code(tripsStaff.client, 'logistics_trips')).toBeUndefined();
    expect(await code(tripsStaff.client, 'logistics_loads')).toBe('42501');
    expect(await code(directoryStaff.client, 'logistics_directory_list')).toBeUndefined();
    expect(await code(directoryStaff.client, 'logistics_loads')).toBe('42501');
    for (const rpc of [
      'logistics_loads',
      'logistics_trips',
      'logistics_directory_list',
      'logistics_home',
    ] as const) {
      expect(await code(noneStaff.client, rpc), rpc).toBe('42501');
    }
  });

  await test.step('what is never delegated is refused even with every key', async () => {
    const all = [
      'home.view',
      'loads.view',
      'loads.quote',
      'loads.edit_rate',
      'loads.publish',
      'offers.respond',
      'loads.cancel',
      'loads.assign',
      'margin.view',
      'trips.view',
      'trips.cancel',
      'trips.chats',
      'directory.view',
      'directory.verify',
      'directory.invite',
      'notifications.view',
    ] as const;
    await setPermissions(loadsStaff, all);
    for (const rpc of [
      'logistics_team',
      'logistics_min_margin',
      'logistics_payment_inbox',
      'logistics_finance_accrual',
      'logistics_finance_trip_margins',
    ] as const) {
      expect(await code(loadsStaff.client, rpc), rpc).toBe('42501');
    }
    for (const table of [
      'freight_ledgers',
      'finance_expenses',
      'audit_log',
      'logistics_margin_approvals',
    ] as const) {
      const { data } = await loadsStaff.client.from(table).select('*').limit(1);
      expect(data ?? [], table).toEqual([]);
    }
    await setPermissions(loadsStaff, profiles[0]?.permissions ?? []);
  });

  await test.step('the margin is a figure for the principal, and for an employee only with margin.view', async () => {
    const context = await browser.newContext({
      locale: 'es-MX',
      timezoneId: 'America/Mexico_City',
    });
    const page = await context.newPage();
    await signInEmployee(page, loadsStaff);
    await page.goto(`/logistica/cargas/${journey.loadId}`);
    // They read both prices of the load (loads.view) and no margin as a figure.
    await expect(page.getByText('$22,000').first()).toBeVisible();
    await expect(page.getByTestId('brokered-margin')).toHaveCount(0);

    await setPermissions(loadsStaff, [...(profiles[0]?.permissions ?? []), 'margin.view']);
    await page.reload();
    await expect(page.getByTestId('brokered-margin')).toHaveText('$2,400');

    await setPermissions(loadsStaff, profiles[0]?.permissions ?? []);
    await page.reload();
    await expect(page.getByTestId('brokered-margin')).toHaveCount(0);
    await context.close();
  });

  await test.step('the employee of trips opens the trip of the journey, and cannot cancel it without trips.cancel', async () => {
    const context = await browser.newContext({
      locale: 'es-MX',
      timezoneId: 'America/Mexico_City',
    });
    const page = await context.newPage();
    await signInEmployee(page, tripsStaff);
    await page.goto(`/logistica/viajes/${journey.tripId}`);
    await expect(page.getByText(tripStatusLabels.delivered).first()).toBeVisible();
    // Only the principal sees the margin of the trip: it is in Finanzas, which this tab does not open.
    await expect(page.getByText('$2,400')).toHaveCount(0);
    const refused = await tripsStaff.client.rpc('logistics_cancel_trip', {
      p_trip_id: journey.tripId,
      p_reason_code: 'carrier_request',
      p_notes: 'No debe poder',
    });
    expect(refused.error?.code).toBe('42501');
    await context.close();
  });

  await test.step('the principal deactivates one and the access is gone at once', async () => {
    const desk = await principal();
    const { error } = await desk.rpc('deactivate_logistics_employee', {
      p_user_id: tripsStaff.userId,
    });
    expect(error).toBeNull();
    expect(await code(tripsStaff.client, 'logistics_trips')).toBe('42501');
  });
});
