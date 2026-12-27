import { expect, test } from '@playwright/test';
import { managerCompanyCopy, managerCompanyErrorCopy } from '@transport/shared';

import { signInAs } from '../support/actors';
import { signInOnWeb, waitForHydration } from '../support/web';

// "Mi empresa" of the Gerente (G4): Jorge creates the business unit "Bajío",
// moves the unit TT-01 to it and gives it to Héctor, who then sees TT-01 in
// his fleet. A coordinator does not get "Mi empresa".

const m = managerCompanyCopy;
const run = Date.now().toString(36).slice(-4);
const bajio = `Bajío ${run}`;

test('the manager organizes business units, units and coordinators', async ({ page, browser }) => {
  await signInOnWeb(page, 'jorge');

  await test.step('create the business unit', async () => {
    await page.getByRole('link', { name: m.title }).click();
    await expect(page).toHaveURL(/\/transportista\/empresa/u);
    const create = page.locator('form', {
      has: page.getByRole('button', { name: m.businessUnits.create }),
    });
    await create.getByLabel(m.businessUnits.nameLabel).fill(bajio);
    await create.getByRole('button', { name: m.businessUnits.create }).click();
    await expect(page.getByText(m.businessUnits.created)).toBeVisible();
    await expect(page.getByRole('row', { name: new RegExp(bajio, 'u') })).toBeVisible();
    // D19-E2: the trips are no longer filtered by business unit.
    await expect(page.getByRole('link', { name: m.businessUnits.viewTrips })).toHaveCount(0);
  });

  await test.step('move TT-01 to it', async () => {
    // In "Camiones": Arturo's row, under "Operadores", names his truck too (Q2).
    const unit = page.locator('#camiones').getByRole('listitem').filter({ hasText: 'TT-01' });
    await unit.getByLabel(m.fleet.move).selectOption({ label: bajio });
    await unit.getByRole('button', { name: m.fleet.moveSubmit }).click();
    await expect(page.getByText(m.fleet.moved)).toBeVisible();
  });

  const hector = await browser.newPage();
  await test.step('Héctor no longer sees TT-01', async () => {
    await signInOnWeb(hector, 'hector');
    await hector.goto('/transportista/flota/unidades');
    await expect(hector.getByText('RF53-01')).toBeVisible();
    await expect(hector.getByText('TT-01')).toHaveCount(0);
  });

  await test.step('give the new business unit to Héctor', async () => {
    const row = page.getByRole('row', { name: /Héctor Ibarra/u });
    await row.getByText(m.coordinators.editUnits).click();
    await row.getByLabel(bajio).check();
    await row.getByRole('button', { name: m.coordinators.saveUnits }).click();
    await expect(page.getByText(m.coordinators.unitsSaved)).toBeVisible();
  });

  await test.step('Héctor sees TT-01 again, now in the new business unit', async () => {
    await hector.reload();
    await expect(hector.getByText('TT-01')).toBeVisible();
    await expect(hector.getByRole('link', { name: m.title })).toHaveCount(0);
    await hector.goto('/transportista/empresa');
    await expect(hector.getByText(m.managerOnly)).toBeVisible();
    await hector.close();
  });
});

// Q4: a business unit is archived while the invitation forms that offer it are
// open, so the server refuses the link. What was chosen has to stay: before,
// the boxes were cleared and the list went back to blank.
test('a refused invitation link keeps the chosen business units', async ({ page }) => {
  const jorge = await signInAs('jorge');
  const temporary = `Temporal ${run}`;
  const invitee = `Coordinador de prueba ${run}`;
  const created = await jorge.rpc('create_business_unit', { p_name: temporary });
  if (created.error) throw new Error(`create_business_unit failed: ${created.error.message}`);
  const unitId = created.data;

  await signInOnWeb(page, 'jorge');
  await page.goto('/transportista/flota/coordinadores/invitar');
  const coordinatorName = page.getByLabel(m.coordinators.inviteeLabel);
  await waitForHydration(coordinatorName);
  const operatorPage = await page.context().newPage();
  await operatorPage.goto('/transportista/flota/operadores/invitar');
  const operatorUnit = operatorPage.getByLabel(m.operators.unitLabel);
  await waitForHydration(operatorUnit);

  const archived = await jorge.rpc('archive_business_unit', { p_id: unitId });
  if (archived.error) throw new Error(`archive_business_unit failed: ${archived.error.message}`);

  await test.step('the link of a coordinator: the boxes and the name stay', async () => {
    const regional = page.getByLabel('Regional Monterrey');
    await page.getByLabel(temporary).check();
    await regional.check();
    await coordinatorName.fill(invitee);
    await page.getByRole('button', { name: m.coordinators.invite }).click();
    await expect(page.getByText(managerCompanyErrorCopy.businessUnitNotFound)).toBeVisible();
    await expect(page.getByLabel(temporary)).toBeChecked();
    await expect(regional).toBeChecked();
    await expect(coordinatorName).toHaveValue(invitee);

    await page.getByLabel(temporary).uncheck();
    await page.getByRole('button', { name: m.coordinators.invite }).click();
    await expect(page.getByTestId('invitation-link')).toHaveValue(/\/invitacion\//u);
    // Issued: the form is empty again for the next coordinator.
    await expect(regional).not.toBeChecked();
    await expect(coordinatorName).toHaveValue('');
  });

  await test.step('the link of an operator: the chosen unit stays', async () => {
    await operatorUnit.selectOption(unitId);
    await operatorPage.getByRole('button', { name: m.operators.invite }).click();
    await expect(
      operatorPage.getByText(managerCompanyErrorCopy.businessUnitNotFound),
    ).toBeVisible();
    await expect(operatorUnit).toHaveValue(unitId);
    await operatorPage.close();
  });

  await test.step('the test link is revoked', async () => {
    const pending = await jorge.from('invitations').select('id').eq('invitee_name', invitee);
    if (pending.error) throw new Error(`invitations failed: ${pending.error.message}`);
    expect(pending.data).toHaveLength(1);
    for (const { id } of pending.data) {
      const revoked = await jorge.rpc('revoke_invitation', { p_invitation_id: id });
      if (revoked.error) throw new Error(`revoke_invitation failed: ${revoked.error.message}`);
    }
  });
});
