import { expect, test } from '@playwright/test';
import { clientLoadStateLabels, clientTripsCopy, offersCopy, roadsCopy } from '@transport/shared';

import {
  addEvidencePhoto,
  assignTrip,
  findTrip,
  makeOffer,
  minimumPhotos,
  recommendationsFor,
  recordTripEvent,
  signInAs,
} from '../support/actors';
import { ids, places } from '../support/demo';
import { acceptPendingOffer, signInOnWeb } from '../support/web';

// Star scenario of the pilot (B26): the unit of a MTY → GDL trip that is still
// unloading in Guadalajara gets the GDL → MTY load as its first
// recommendation, and that return trip is contracted before the unloading
// ends. Demo data: supabase/seed.sql (docs/demo-local.md).

test('the GDL → MTY return trip is contracted before the unloading in Guadalajara ends', async ({
  page,
  browser,
}) => {
  const jorge = await signInAs('jorge');

  await test.step('the MTY → GDL trip is unloading, with an estimated end', async () => {
    const trip = await findTrip(jorge, { tripId: ids.unloadingTrip });
    expect(trip.status).toBe('unloading');
    expect(trip.estimated_unload_end_at).not.toBeNull();
    expect(Date.parse(trip.estimated_unload_end_at ?? '')).toBeGreaterThan(Date.now());
  });

  await test.step('the return load is the first recommendation of the unit', async () => {
    const { source, recommendations } = await recommendationsFor(jorge, ids.dryVan);
    test.info().annotations.push({ type: 'recommendations', description: source });
    // CI serves the functions (`supabase start`): the fallback must not hide a
    // broken Edge Function there. Local runs may skip serving them.
    if (process.env.CI) expect(source).toBe('edge-function');
    const [first] = recommendations;
    expect(first?.loadId).toBe(ids.returnLoad);
    expect(first?.origin.city).toBe('Guadalajara');
    expect(first?.destination.city).toBe('Monterrey');
    // The carrier accepts the proposed price with the unit that is unloading.
    await makeOffer(jorge, {
      loadId: ids.returnLoad,
      amountCents: first?.proposedPriceCents ?? 0,
      vehicleId: ids.dryVan,
    });
  });

  await test.step('the shipper accepts the offer on the web', async () => {
    await signInOnWeb(page, 'luis');
    await page.goto(`/cliente/cargas/${ids.returnLoad}`);
    await page.getByRole('link', { name: offersCopy.board.open }).click();
    await acceptPendingOffer(page);
  });

  await test.step('the return trip exists while the first trip is still unloading', async () => {
    const unloading = await findTrip(jorge, { tripId: ids.unloadingTrip });
    const returnTrip = await findTrip(jorge, { loadId: ids.returnLoad });
    expect(unloading.status).toBe('unloading');
    expect(unloading.delivered_at).toBeNull();
    expect(returnTrip.status).toBe('pending_assignment');
    expect(Date.parse(returnTrip.created_at)).toBeLessThan(
      Date.parse(unloading.estimated_unload_end_at ?? ''),
    );

    await page.goto(`/cliente/cargas/${ids.returnLoad}`);
    await page.getByRole('link', { name: clientTripsCopy.loadLink }).click();
    await expect(page.getByRole('heading', { name: 'Guadalajara → Monterrey' })).toBeVisible();
    await expect(page.getByText(clientLoadStateLabels.assigned).first()).toBeVisible();
  });

  await test.step('the operator finishes unloading and takes the return trip', async () => {
    const pedro = await signInAs('pedro');
    const photos = await minimumPhotos(pedro, 'delivery');
    for (let i = 0; i < photos; i += 1) {
      await addEvidencePhoto(pedro, {
        tripId: ids.unloadingTrip,
        stage: 'delivery',
        at: places.guadalajaraDelivery,
      });
    }
    await recordTripEvent(pedro, {
      tripId: ids.unloadingTrip,
      event: 'unloading_finished',
      at: places.guadalajaraDelivery,
      receivedBy: 'Martha Ruiz (almacén)',
    });
    expect((await findTrip(jorge, { tripId: ids.unloadingTrip })).status).toBe('delivered');

    const returnTrip = await findTrip(jorge, { loadId: ids.returnLoad });
    await assignTrip(jorge, {
      tripId: returnTrip.id,
      vehicleId: ids.dryVan,
      operatorId: ids.pedroOperator,
    });
    expect((await findTrip(pedro, { tripId: returnTrip.id })).status).toBe('assigned');
  });

  await test.step('the trip carries its assigned route: mandatory, on the map and segment by segment', async () => {
    // D31-E1: assign_trip stored the corridor GDL → MTY with the trip. Andrea
    // (its Coordinadora) reads it; confirming it is the operator's, in the app.
    const returnTrip = await findTrip(jorge, { loadId: ids.returnLoad });
    const andrea = await browser.newPage();
    await signInOnWeb(andrea, 'andrea');
    await andrea.goto(`/transportista/viajes/${returnTrip.id}`);
    const section = andrea.locator('section', {
      has: andrea.getByRole('heading', { name: roadsCopy.section }),
    });
    await expect(section.getByText(roadsCopy.mandatory)).toBeVisible();
    await expect(section.getByText(roadsCopy.acknowledge.pendingStaff)).toBeVisible();
    const segments = section.getByTestId('assigned-route-segments').getByRole('listitem');
    const segmentCount = await segments.count();
    expect(segmentCount).toBeGreaterThan(1);
    // Each segment says "Cuota" or "Libre" and its kilometres.
    await expect(segments.first()).toContainText(/Cuota|Libre/u);
    await expect(segments.first()).toContainText(/\d km/u);
    await expect(section.getByTestId('assigned-route-summary')).toContainText(/km en total/u);
    // Without a Maps key the map gives way to its diagram; the navigation
    // opens Google Maps through the points of the corridor.
    const maps = andrea.getByRole('link', { name: roadsCopy.map.openGoogleMaps });
    const href = new URL((await maps.getAttribute('href')) ?? '');
    expect(href.origin + href.pathname).toBe('https://www.google.com/maps/dir/');
    expect(href.searchParams.get('waypoints')?.split('|').length).toBeGreaterThan(0);

    // The load of the trip shows that same stored route (what the operator
    // confirms), no longer what the catalog would assign today.
    await andrea.goto(`/transportista/cargas/${ids.returnLoad}`);
    const onLoad = andrea.locator('section', {
      has: andrea.getByRole('heading', { name: roadsCopy.section }),
    });
    await expect(onLoad.getByText(roadsCopy.mandatory)).toBeVisible();
    await expect(onLoad.getByText(roadsCopy.acknowledge.pendingStaff)).toBeVisible();
    await expect(onLoad.getByText(roadsCopy.beforeAssignment, { exact: false })).toHaveCount(0);
    // The warnings of unsafe stretches stay after the assignment: the list,
    // or the line that says the route has none at the hour of passage.
    await expect(
      onLoad.getByTestId('route-warnings').or(onLoad.getByText(roadsCopy.noRisks)),
    ).toBeVisible();
    await expect(onLoad.getByTestId('assigned-route-segments').getByRole('listitem')).toHaveCount(
      segmentCount,
    );
    await andrea.close();
  });
});
