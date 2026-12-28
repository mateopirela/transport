import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  carrierTripsCopy,
  carrierWebCopy,
  clientTripsCopy,
  documentGateCopy,
  fleetCopy,
  roadsCopy,
  specialRequirementLabels,
  tripCancelCopy,
  tripDocumentKindLabels,
  tripStatusLabels,
  unitTypeLabels,
  vehicleReadinessLabels,
  validationMessages,
} from '@transport/shared';

import { acceptOffer, findTrip, makeOffer, pendingCarrierOffer, signInAs } from '../support/actors';
import { ids } from '../support/demo';
import { SAMPLE_PDF, signInOnWeb, waitForHydration } from '../support/web';

// Carrier web (G10b): the León → Apodaca load is contracted with the offer of
// the "Corredor MTY–GDL" business unit (carrier-web-offer.spec.ts leaves it
// pending; alone, Andrea offers here through the same RPC). Andrea, its
// Coordinadora, assigns CS53-01 and Pedro López on the web and uploads the
// Carta Porte; her fleet shows only her business unit; Héctor, Coordinador
// of "Regional Monterrey", cannot open that trip; Jorge, the Gerente,
// registers a unit in "Regional Monterrey" that only Héctor sees, finds it
// cannot travel nor take the trip until its documents are approved (R4, D45)
// and then archives it; finally Andrea cancels the trip, so CS53-01 is free again for
// return-trip.spec.ts. Demo data: supabase/seed.sql (docs/demo-local.md).

const LEON_ROUTE = 'León, Guanajuato → Apodaca, Nuevo León';
const LEON_HEADING = 'León → Apodaca';
const TEST_PLATE = 'PRB1234';
const CANCEL_REASON = 'El cliente pospuso la carga.';
const c = carrierWebCopy.trips;
const f = carrierWebCopy.fleet;

/** Picks the option of a select whose text mentions `text`. */
async function selectByText(select: ReturnType<Page['getByLabel']>, text: string) {
  const value = await select.locator('option', { hasText: text }).first().getAttribute('value');
  if (!value) throw new Error(`No option mentions ${text}`);
  await select.selectOption(value);
}

/** The features ticked on screen, which are the ones the next save sends. */
function tickedFeatures(form: Locator): Promise<string[]> {
  return form
    .locator('input[name="features"]:checked')
    .evaluateAll((boxes) => boxes.map((box) => (box as HTMLInputElement).value));
}

test('the carrier staff assign, document and cancel trips and run the fleet on the web', async ({
  browser,
}) => {
  const sofia = await signInAs('sofia');

  const tripId =
    await test.step('the León → Apodaca load is contracted with the corridor offer', async () => {
      let offerId = await pendingCarrierOffer(sofia, ids.leonLoad);
      if (!offerId) {
        const andrea = await signInAs('andrea');
        offerId = await makeOffer(andrea, {
          loadId: ids.leonLoad,
          amountCents: 3_200_000,
          vehicleId: ids.dryVan,
        });
      }
      await acceptOffer(sofia, offerId);
      const trip = await findTrip(sofia, { loadId: ids.leonLoad });
      expect(trip.status).toBe('pending_assignment');
      return trip.id;
    });

  const andreaContext = await browser.newContext();
  const andrea = await andreaContext.newPage();
  await signInOnWeb(andrea, 'andrea');

  await test.step('Andrea finds the trip to assign and assigns CS53-01 with Pedro', async () => {
    await andrea.goto('/transportista/viajes');
    await expect(andrea.getByRole('heading', { name: c.title })).toBeVisible();
    await andrea
      .getByRole('row')
      .filter({ hasText: LEON_ROUTE })
      .getByRole('link', { name: c.open })
      .click();
    await expect(andrea).toHaveURL(new RegExp(`/transportista/viajes/${tripId}`, 'u'));
    await expect(andrea.getByRole('heading', { name: LEON_HEADING })).toBeVisible();
    await expect(andrea.getByText(tripStatusLabels.pending_assignment).first()).toBeVisible();

    await selectByText(andrea.getByLabel(c.assign.unit), 'CS53-01');
    await selectByText(andrea.getByLabel(c.assign.operator), 'Pedro López');
    await andrea.getByRole('button', { name: c.assign.submit }).click();
    await andrea.getByRole('button', { name: c.assign.confirm }).click();
    await expect(andrea.getByText(c.assign.done)).toBeVisible();
    await expect(andrea.getByText(tripStatusLabels.assigned).first()).toBeVisible();
    await expect(
      andrea.getByText(carrierTripsCopy.assign.current('CS53-01', 'Pedro López')),
    ).toBeVisible();
    // D31-E4: León → Apodaca has no corridor in the catalog and the local stack
    // has no maps provider, so its route is not available (nor mandatory).
    await expect(andrea.getByRole('heading', { name: roadsCopy.section })).toBeVisible();
    await expect(andrea.getByText(roadsCopy.pending.title)).toBeVisible();
    await expect(andrea.getByText(roadsCopy.mandatory)).toHaveCount(0);
    // D19-E2: neither the trip nor the assignment names a business unit.
    await expect(andrea.getByText(/unidad de negocio/iu)).toHaveCount(0);
  });

  await test.step('Andrea uploads the Carta Porte and the checklist ticks it', async () => {
    const upload = clientTripsCopy.documents.upload;
    const form = andrea
      .locator('form')
      .filter({ has: andrea.getByRole('button', { name: upload.submit }) });
    await form.getByLabel(upload.kind).selectOption('carta_porte');
    await form.getByLabel(upload.file).setInputFiles(SAMPLE_PDF);
    await form.getByRole('button', { name: upload.submit }).click();
    await expect(andrea.getByText(c.documents.done)).toBeVisible();
    await expect(
      andrea.getByRole('link', {
        name: `${tripDocumentKindLabels.carta_porte} · ${SAMPLE_PDF.name}`,
      }),
    ).toBeVisible();
  });

  await test.step('Andrea sees only the fleet of her business unit, without the add buttons', async () => {
    await andrea.goto('/transportista/flota/unidades');
    await expect(andrea.getByText('CS53-01').first()).toBeVisible();
    await expect(andrea.getByText('TRN-01').first()).toBeVisible();
    await expect(andrea.getByText('RF53-01')).toHaveCount(0);
    await expect(andrea.getByRole('link', { name: f.units.add })).toHaveCount(0);
    await andrea.goto('/transportista/flota/operadores');
    await expect(andrea.getByText('Pedro López').first()).toBeVisible();
    // R4: the seed's operators have their documents approved.
    await expect(
      andrea
        .getByRole('row')
        .filter({ hasText: 'Pedro López' })
        .getByText(documentGateCopy.fleet.canTravel),
    ).toBeVisible();
    await expect(andrea.getByText('Raúl Méndez')).toHaveCount(0);
    await expect(andrea.getByRole('link', { name: f.operators.add })).toHaveCount(0);
  });

  const hectorContext = await browser.newContext();
  const hector = await hectorContext.newPage();
  await signInOnWeb(hector, 'hector');

  await test.step('Héctor cannot open the corridor trip nor see it in his list', async () => {
    await hector.goto(`/transportista/viajes/${tripId}`);
    await expect(hector.getByText(c.errors.notFound)).toBeVisible();
    await hector.goto('/transportista/viajes');
    await expect(hector.getByRole('heading', { name: c.title })).toBeVisible();
    await expect(hector.getByRole('row').filter({ hasText: LEON_ROUTE })).toHaveCount(0);
  });

  const jorgeContext = await browser.newContext();
  const jorge = await jorgeContext.newPage();
  await signInOnWeb(jorge, 'jorge');

  const unitUrl = await test.step('Jorge registers a unit in "Regional Monterrey"', async () => {
    await jorge.goto('/transportista/flota/unidades');
    await jorge.getByRole('link', { name: f.units.add }).click();
    const form = jorge
      .locator('form')
      .filter({ has: jorge.getByRole('button', { name: fleetCopy.units.save }) });
    await form.getByLabel(fleetCopy.units.truckLabel).selectOption('torton');
    await form.getByLabel(f.businessUnitField).selectOption({ label: 'Regional Monterrey' });
    await form.getByLabel(fleetCopy.units.plateLabel).fill(TEST_PLATE);
    await form.getByLabel(fleetCopy.units.axlesLabel).selectOption('C3-10');
    await form.getByLabel(fleetCopy.units.unitTypeLabel).selectOption('dry_van');
    await form.getByLabel(fleetCopy.units.lengthLabel, { exact: true }).selectOption('other');
    await form.getByLabel(fleetCopy.units.lengthOtherLabel).fill('24');
    // Over the gross weight of its axles: refused, and every choice stays.
    await form.getByLabel(fleetCopy.units.capacityTonsLabel).fill('28');
    await form.getByLabel(specialRequirementLabels.tarp).check();
    await form.getByLabel(specialRequirementLabels.liftgate).check();
    await form.getByLabel(fleetCopy.units.cameraLabel).check();
    await form.getByRole('button', { name: fleetCopy.units.save }).click();
    const refused = { gross: '27.5', tare: '11', load: '16.5', typicalTare: true };
    await expect(form.getByText(validationMessages.capacityOverGross(refused))).toBeVisible();
    await expect(form.getByLabel(fleetCopy.units.axlesLabel)).toHaveValue('C3-10');
    await expect(form.getByLabel(fleetCopy.units.cameraLabel)).toBeChecked();
    await expect(form.getByLabel(fleetCopy.units.gpsLabel)).not.toBeChecked();
    await expect.poll(() => tickedFeatures(form)).toEqual(['liftgate', 'tarp']);
    await form.getByLabel(fleetCopy.units.capacityTonsLabel).fill('12');
    await form.getByRole('button', { name: fleetCopy.units.save }).click();
    await expect(jorge).toHaveURL(/\/transportista\/flota\/unidades\/[0-9a-f-]{36}/u);
    await expect(jorge.getByText(f.units.created)).toBeVisible();
    return jorge.url();
  });

  await test.step('Jorge edits the unit and the form keeps the saved values', async () => {
    const form = jorge
      .locator('form')
      .filter({ has: jorge.getByRole('button', { name: fleetCopy.units.save }) });
    await form.getByLabel(fleetCopy.units.fleetNumberLabel).fill('PRB-01');
    await form.getByRole('button', { name: fleetCopy.units.save }).click();
    await expect(jorge.getByText(f.units.saved)).toBeVisible();
    await expect(form.getByLabel(fleetCopy.units.plateLabel)).toHaveValue(TEST_PLATE);
    await expect(form.getByLabel(fleetCopy.units.fleetNumberLabel)).toHaveValue('PRB-01');
    // N1: what was registered comes back, in tons.
    await expect(form.getByLabel(fleetCopy.units.truckLabel)).toHaveValue('torton');
    await expect(form.getByLabel(fleetCopy.units.unitTypeLabel)).toHaveValue('dry_van');
    await expect(form.getByLabel(fleetCopy.units.lengthLabel, { exact: true })).toHaveValue(
      'other',
    );
    await expect(form.getByLabel(fleetCopy.units.axlesLabel)).toHaveValue('C3-10');
    await expect(form.getByLabel(fleetCopy.units.capacityTonsLabel)).toHaveValue('12');
    await expect(form.getByLabel(fleetCopy.units.cameraLabel)).toBeChecked();
    await expect(form.getByLabel(fleetCopy.units.gpsLabel)).not.toBeChecked();
  });

  await test.step('a refused edit keeps everything Jorge changed, and the next save stores it', async () => {
    const form = jorge
      .locator('form')
      .filter({ has: jorge.getByRole('button', { name: fleetCopy.units.save }) });
    await jorge.reload();
    await waitForHydration(form.getByLabel(fleetCopy.units.plateLabel));
    await expect.poll(() => tickedFeatures(form)).toEqual(['liftgate', 'tarp']);
    await form.getByLabel(specialRequirementLabels.liftgate).uncheck();
    await form.getByLabel(specialRequirementLabels.cargo_securing).check();
    await form.getByLabel(fleetCopy.units.cameraLabel).uncheck();
    await form.getByLabel(fleetCopy.units.gpsLabel).check();
    await form.getByLabel(fleetCopy.units.fleetNumberLabel).fill('');
    await form.getByLabel(fleetCopy.units.modelYearLabel).fill('1900');
    const expectEdited = async () => {
      // Polled: right after a reload the form may not be there yet.
      await expect.poll(() => tickedFeatures(form)).toEqual(['tarp', 'cargo_securing']);
      await expect(form.getByLabel(fleetCopy.units.cameraLabel)).not.toBeChecked();
      await expect(form.getByLabel(fleetCopy.units.gpsLabel)).toBeChecked();
      await expect(form.getByLabel(fleetCopy.units.fleetNumberLabel)).toHaveValue('');
    };
    await form.getByRole('button', { name: fleetCopy.units.save }).click();
    await expect(form.getByLabel(fleetCopy.units.modelYearLabel)).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await expect(form.getByLabel(fleetCopy.units.modelYearLabel)).toHaveValue('1900');
    await expectEdited();
    await form.getByLabel(fleetCopy.units.modelYearLabel).fill('2020');
    await form.getByRole('button', { name: fleetCopy.units.save }).click();
    await expect(jorge.getByText(f.units.saved)).toBeVisible();
    await expectEdited();
    await jorge.reload();
    await expectEdited();
    // The number that finds the unit in the next steps.
    await waitForHydration(form.getByLabel(fleetCopy.units.fleetNumberLabel));
    await form.getByLabel(fleetCopy.units.fleetNumberLabel).fill('PRB-01');
    await form.getByRole('button', { name: fleetCopy.units.save }).click();
    await expect(jorge.getByText(f.units.saved)).toBeVisible();
  });

  await test.step('a refused route keeps the unit types and the cities', async () => {
    await jorge.goto('/transportista/rutas');
    const form = jorge
      .locator('form')
      .filter({ has: jorge.getByRole('button', { name: fleetCopy.routes.save }) });
    const destination = form.getByLabel(fleetCopy.routes.destinationLabel);
    await waitForHydration(destination);
    await destination.selectOption('mty');
    await form.getByLabel(unitTypeLabels.dry_van).check();
    await form.getByRole('button', { name: fleetCopy.routes.save }).click();
    await expect(destination).toHaveAttribute('aria-invalid', 'true');
    await expect(destination).toHaveValue('mty');
    await expect(form.getByLabel(unitTypeLabels.dry_van)).toBeChecked();
  });

  await test.step('the new unit cannot travel nor take the trip without its documents (R4)', async () => {
    // Catalog order: card, permits, insurance (D16).
    const gate = documentGateCopy.unit.notApproved(
      'Tarjeta de circulación, Permisos correspondientes y Seguro vigente',
    );
    await jorge.goto(unitUrl);
    await expect(jorge.getByText(vehicleReadinessLabels.missing_documents).first()).toBeVisible();
    await expect(jorge.getByText(gate)).toBeVisible();
    await expect(jorge.getByText(fleetCopy.availability.blocked)).toBeVisible();

    await jorge.goto(`/transportista/viajes/${tripId}`);
    await selectByText(jorge.getByLabel(c.assign.unit), 'PRB-01');
    await expect(jorge.getByText(gate)).toBeVisible();
    await expect(jorge.getByRole('button', { name: c.assign.resubmit })).toBeDisabled();
  });

  await test.step('only Héctor sees the new unit', async () => {
    await hector.goto('/transportista/flota/unidades');
    await expect(hector.getByText(TEST_PLATE).first()).toBeVisible();
    await andrea.goto('/transportista/flota/unidades');
    await expect(andrea.getByText(TEST_PLATE)).toHaveCount(0);
  });

  await test.step('Jorge archives the unit', async () => {
    await jorge.goto(unitUrl);
    await jorge.getByText(f.archive.unit, { exact: true }).click();
    await jorge.getByRole('button', { name: f.archive.confirm }).click();
    await expect(jorge).toHaveURL(/\/transportista\/flota\/unidades\?/u);
    await expect(jorge.getByText(f.units.archived)).toBeVisible();
    await expect(jorge.getByText(TEST_PLATE)).toHaveCount(0);
  });

  await test.step('Andrea cancels the trip with a reason', async () => {
    await andrea.goto(`/transportista/viajes/${tripId}`);
    // G5: a reason from the list; "Otro" with the text as its notes.
    await andrea.getByText(tripCancelCopy.open, { exact: true }).click();
    await andrea.getByLabel(tripCancelCopy.reason).selectOption('other');
    await andrea.getByLabel(tripCancelCopy.notes).fill(CANCEL_REASON);
    await andrea.getByRole('button', { name: tripCancelCopy.confirm }).click();
    // The page revalidates at once: the form gives way to the cancelled notice.
    await expect(andrea.getByText(carrierTripsCopy.detail.cancelled(CANCEL_REASON))).toBeVisible();
    await expect(andrea.getByText(tripStatusLabels.cancelled).first()).toBeVisible();
    expect((await findTrip(sofia, { tripId })).status).toBe('cancelled');
  });

  await Promise.all([andreaContext.close(), hectorContext.close(), jorgeContext.close()]);
});

// Q2: the truck of each operator, on "Mi empresa" (Gerente) and on the
// operator's page (also the Coordinador). Both operators are of "Regional
// Monterrey" and end with the truck of the seed: Raúl RF53-01, Arturo TT-01.
test('the carrier staff assign, change and remove the truck of an operator', async ({
  page: jorge,
  browser,
}) => {
  const t = fleetCopy.operators.truck;
  const reefer = '73UJ9D · RF53-01';
  const torton = '25AP8K · TT-01';
  await signInOnWeb(jorge, 'jorge');

  await test.step('Jorge changes, removes and assigns the truck of an operator', async () => {
    await jorge.goto('/transportista/empresa');
    const operators = jorge.locator('#operadores').getByRole('listitem');
    const raul = operators.filter({ hasText: 'Raúl Méndez' });
    const arturo = operators.filter({ hasText: 'Arturo Cantú' });
    const dialog = jorge.getByRole('dialog');
    const field = dialog.getByLabel(t.label, { exact: true });
    await expect(raul).toContainText(t.current([reefer]));
    await expect(arturo).toContainText(t.current([torton]));

    // Only the trucks of his business unit; TT-01 says who drives it.
    const change = raul.getByRole('button', { name: t.change });
    await waitForHydration(change);
    await change.click();
    await expect(field.locator('option', { hasText: 'CS53-01' })).toHaveCount(0);
    await expect(field.locator('option', { hasText: 'TRN-01' })).toHaveCount(0);
    await selectByText(field, 'TT-01');
    await expect(dialog.getByText(t.replaceWarning(torton, 'Arturo Cantú'))).toBeVisible();
    // Not confirmed: refused, and the choice stays.
    await dialog.getByRole('button', { name: t.save }).click();
    await expect(dialog.getByText(t.errors.notConfirmed(torton, 'Arturo Cantú'))).toBeVisible();
    await expect(field.locator('option:checked')).toContainText('TT-01');
    await dialog.getByLabel(t.replaceConfirm('Arturo Cantú')).check();
    await dialog.getByRole('button', { name: t.save }).click();
    await expect(dialog).toHaveCount(0);
    await expect(raul).toContainText(t.current([torton]));
    await expect(raul).toContainText(t.released([reefer]));
    await expect(arturo).toContainText(t.current([]));

    // Without a truck, also after a reload.
    await raul.getByRole('button', { name: t.change }).click();
    await field.selectOption({ label: t.none });
    await dialog.getByRole('button', { name: t.remove }).click();
    await expect(dialog).toHaveCount(0);
    await expect(raul).toContainText(t.removed);
    await jorge.reload();
    await expect(raul).toContainText(t.current([]));

    // As the seed left them, for the later specs.
    for (const [row, truck] of [
      [raul, reefer],
      [arturo, torton],
    ] as const) {
      const assign = row.getByRole('button', { name: t.assign });
      await waitForHydration(assign);
      await assign.click();
      await field.selectOption({ label: truck });
      await dialog.getByRole('button', { name: t.save }).click();
      await expect(dialog).toHaveCount(0);
      await expect(row).toContainText(t.current([truck]));
    }
  });

  const hector = await browser.newPage();
  await test.step('Héctor finds it on the page of his operator', async () => {
    await signInOnWeb(hector, 'hector');
    await hector.goto('/transportista/flota/operadores');
    await hector
      .getByRole('row')
      .filter({ hasText: 'Raúl Méndez' })
      .getByRole('link', { name: f.operators.open })
      .click();
    await expect(hector.getByText(reefer)).toBeVisible();
    await expect(hector.getByRole('button', { name: t.change })).toBeVisible();
  });
  await hector.close();
});
