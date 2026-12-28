import { expect, test } from '@playwright/test';
import {
  carrierTripsCopy,
  carrierWebCopy,
  loadMatchingCopy,
  tripStatusLabels,
} from '@transport/shared';

import {
  acceptOffer,
  assignTrip,
  deskClient,
  findTrip,
  loadWithCarriers,
  makeOffer,
  signInAs,
} from '../support/actors';
import { ids } from '../support/demo';
import { signInOnWeb, waitForHydration } from '../support/web';

// Y4: the unit assigned to a contracted trip matches what the load asked for.
// Andrea wins a load that asks for a 53 ft dry van without naming a unit.
// Jorge, the Gerente, may pick from the whole company: RF53-01 (refrigerated)
// and TT-01 (a torton) say why not, and CS53-01 is taken. In between, its
// length changes while the form is open and the server refuses it: the form
// keeps the choice. The rest of the rule is in 164_unit_on_assign.test.sql.

const c = carrierWebCopy.trips.assign;
const m = loadMatchingCopy.assign;

/** The length recorded of CS53-01 (53 ft in the seed). */
async function setLength(feet: number): Promise<void> {
  const jorge = await signInAs('jorge');
  const { error } = await jorge
    .from('vehicles')
    .update({ body_length_ft: feet })
    .eq('id', ids.dryVan);
  expect(error).toBeNull();
}

let tripId: string | undefined;

test.afterEach(async () => {
  await setLength(53);
  if (!tripId) return;
  // CS53-01 and Pedro are free again for whatever runs next, whatever failed.
  const { error } = await (
    await signInAs('jorge')
  ).rpc('cancel_trip', {
    p_trip_id: tripId,
    p_reason_code: 'carrier_request',
    p_notes: '',
  });
  tripId = undefined;
  expect(error).toBeNull();
});

test('a trip only takes a unit that matches what its load asked for', async ({ page }) => {
  const sofia = await signInAs('sofia');
  const jorge = await signInAs('jorge');
  const wonId = await test.step('Andrea wins the load without naming a unit', async () => {
    const loadId = await loadWithCarriers(sofia, {
      unitType: 'dry_van',
      weightKg: 20000,
      truck: {
        truckType: 'fifth_wheel',
        bodyType: 'dry_van',
        bodyLengthFt: 53,
        doubleTrailer: false,
      },
    });
    const offerId = await makeOffer(await signInAs('andrea'), { loadId, amountCents: 2_400_000 });
    await acceptOffer(await deskClient(), offerId);
    tripId = (await findTrip(jorge, { loadId })).id;
    return tripId;
  });

  await signInOnWeb(page, 'jorge');
  await page.goto(`/transportista/viajes/${wonId}`);
  const unit = page.getByLabel(c.unit);
  const submit = page.getByRole('button', { name: c.submit });
  await waitForHydration(unit);

  await test.step('a unit that does not match says why and is not sent', async () => {
    await expect(unit.locator(`option[value="${ids.reefer}"]`)).toContainText(m.tag(['body']));
    await page.getByLabel(c.operator).selectOption(ids.pedroOperator);
    await unit.selectOption(ids.reefer);
    await expect(page.getByText(m.refused(['body']))).toBeVisible();
    await expect(submit).toBeDisabled();
    await unit.selectOption(ids.torton);
    await expect(submit).toBeDisabled();
  });

  await test.step('the server refuses one that stopped matching, and the choice stays', async () => {
    await unit.selectOption(ids.dryVan);
    await submit.click();
    await setLength(40);
    await page.getByRole('button', { name: c.confirm }).click();
    await expect(page.getByText(m.refused(['length']))).toHaveCount(1);
    await expect(unit).toHaveValue(ids.dryVan);
    await expect(page.getByLabel(c.operator)).toHaveValue(ids.pedroOperator);
    // The form read the units again.
    await expect(unit.locator(`option[value="${ids.dryVan}"]`)).toContainText(m.tag(['length']));
    await expect(submit).toBeDisabled();
    // It was said of that unit: with another one it is gone.
    await unit.selectOption(ids.reefer);
    await expect(page.getByText(m.refused(['body']))).toBeVisible();
    await expect(page.getByText(m.refused(['length']))).toHaveCount(0);
    expect((await findTrip(jorge, { tripId: wonId })).status).toBe('pending_assignment');
  });

  await test.step('nor does the API take another way in', async () => {
    await expect(
      assignTrip(jorge, { tripId: wonId, vehicleId: ids.torton, operatorId: ids.raulOperator }),
    ).rejects.toThrow('does not match the load');
    // The client of the load learns nothing of the units of the carrier.
    const { data } = await sofia.rpc('carrier_trip_refused_units', { p_trip_id: wonId });
    expect(data).toEqual([]);
  });

  await test.step('the one that matches is assigned', async () => {
    await setLength(53);
    await page.reload();
    await waitForHydration(unit);
    await unit.selectOption(ids.dryVan);
    await page.getByLabel(c.operator).selectOption(ids.pedroOperator);
    await submit.click();
    await page.getByRole('button', { name: c.confirm }).click();
    await expect(page.getByText(c.done)).toBeVisible();
    await expect(page.getByText(tripStatusLabels.assigned).first()).toBeVisible();
    await expect(
      page.getByText(carrierTripsCopy.assign.current('CS53-01', 'Pedro López')),
    ).toBeVisible();
  });
});
