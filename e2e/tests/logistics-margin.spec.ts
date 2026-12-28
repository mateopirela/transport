import { expect, test } from '@playwright/test';
import {
  adminPanelCopy,
  authCopy,
  brokeredCopy,
  legalCopy,
  logisticsCopy,
  logisticsMarginCopy,
  secondFactorCopy,
} from '@transport/shared';

import { makeOffer, signInAs, signInAsStaff } from '../support/actors';
import { hoursFromNow } from '../support/data';
import { ids } from '../support/demo';
import { waitForConfirmationPath } from '../support/mailpit';
import {
  acceptTermsOnWeb,
  confirmDialog,
  passSecondFactorOnWeb,
  signInOnWeb,
} from '../support/web';

// Margen mínimo y aprobaciones (L5, L-D1). The principal sets the minimum
// margin (1,500 pesos) in Equipo. An employee with loads.view and offers.respond
// accepts an offer that leaves 1,000: the offer stays pending and the principal
// finds the request in Cargas, approves it and the load is contracted. The
// employee reads that the request waits, never the margin.

const f = authCopy.fields;
const m = logisticsMarginCopy;
const run = Date.now();
const marker = `L5 ${run}`;

const employee = {
  // Unique per run (letters only): Equipo lists every earlier run's employee by name.
  fullName: `Marta Quintero ${String(run)
    .slice(-6)
    .replace(/\d/gu, (d) => 'abcdefghij'[Number(d)] ?? 'x')}`,
  email: `marta.e2e.${run}@demo.test`,
  phone: '8155550188',
  password: 'Prueba1234',
};

function payload() {
  return {
    origin: {
      address: 'Av. Constitución 500, Centro',
      city: 'Monterrey',
      state: 'Nuevo León',
      lat: 25.6866,
      lng: -100.3161,
    },
    destination: {
      address: 'Av. Vallarta 3100, Vallarta Poniente',
      city: 'Guadalajara',
      state: 'Jalisco',
      lat: 20.6736,
      lng: -103.3927,
    },
    pickupWindow: { start: hoursFromNow(72).toISOString(), end: hoursFromNow(78).toISOString() },
    deliveryWindow: { start: hoursFromNow(96).toISOString(), end: hoursFromNow(102).toISOString() },
    cargoType: 'palletized',
    description: `Tarimas de empaque (${marker})`,
    weightKg: 9000,
    unitType: 'dry_van',
    specialRequirements: [],
    proposedPriceCents: 2_000_000,
  };
}

test('an offer under the minimum margin waits for the principal, who approves it', async ({
  page,
  browser,
}) => {
  const desk = await signInAsStaff('logistica');
  let loadId = '';
  let offerId = '';

  await test.step('a published load with one offer that leaves 1,000 pesos', async () => {
    const sofia = await signInAs('sofia');
    const jose = await signInAs('jose');
    const requested = await sofia.rpc('request_brokered_load', { p_load: payload() });
    expect(requested.error).toBeNull();
    loadId = requested.data as string;
    expect(
      (
        await desk.rpc('admin_quote_brokered_load', {
          p_load_id: loadId,
          p_client_price_cents: 2_000_000,
          p_carrier_price_cents: 1_800_000,
        })
      ).error,
    ).toBeNull();
    expect(
      (
        await sofia.rpc('approve_brokered_quote', {
          p_load_id: loadId,
          p_client_price_cents: 2_000_000,
        })
      ).error,
    ).toBeNull();
    offerId = await makeOffer(jose, { loadId, amountCents: 1_900_000, vehicleId: ids.jsmUnit });
  });

  await signInOnWeb(page, 'logistica');

  await test.step('the principal sets the minimum margin in Equipo', async () => {
    await page.goto('/logistica/equipo');
    await page.getByLabel(m.policy.label).fill('1500');
    await page.getByRole('button', { name: m.policy.submit }).click();
    await expect(page.getByText(m.policy.saved)).toBeVisible();
    expect((await desk.rpc('logistics_min_margin')).data).toBe(150_000);
  });

  // An employee with the two permissions (as in the team spec: invitation, email, second factor).
  const guest = await browser.newContext({ locale: 'es-MX', timezoneId: 'America/Mexico_City' });
  const newbie = await guest.newPage();
  await test.step('an employee joins and the principal gives them loads.view, offers.respond and notifications.view', async () => {
    await page.goto('/logistica/equipo');
    await page.getByLabel(logisticsCopy.team.invite.nameLabel).fill(employee.fullName);
    await page.getByRole('button', { name: logisticsCopy.team.invite.submit }).click();
    const field = page.getByTestId('employee-invitation-link');
    await expect(field).toBeVisible();
    const link = new URL(await field.inputValue()).pathname;

    await newbie.goto(link);
    await newbie.getByLabel(f.fullName).fill(employee.fullName);
    await newbie.getByLabel(f.email).fill(employee.email);
    await newbie.getByLabel(f.phone).fill(employee.phone);
    await newbie.getByLabel(f.password, { exact: true }).fill(employee.password);
    await newbie.getByLabel(f.passwordConfirmation).fill(employee.password);
    await newbie.getByRole('button', { name: logisticsCopy.employeeInvitation.submit }).click();
    await expect(newbie.getByText(legalCopy.acceptTerms.required)).toBeVisible();
    await newbie.getByLabel(f.password, { exact: true }).fill(employee.password);
    await newbie.getByLabel(f.passwordConfirmation).fill(employee.password);
    await acceptTermsOnWeb(newbie);
    await newbie.getByRole('button', { name: logisticsCopy.employeeInvitation.submit }).click();
    await expect(newbie.getByText(logisticsCopy.employeeInvitation.checkEmail)).toBeVisible();
    await newbie.goto(await waitForConfirmationPath(employee.email));
    await newbie.getByRole('button', { name: logisticsCopy.employeeInvitation.join }).click();
    await expect(newbie).toHaveURL(/\/segundo-factor/u);
    await newbie.getByRole('button', { name: secondFactorCopy.enroll.start }).click();
    const key =
      (await newbie.getByLabel(secondFactorCopy.enroll.secretLabel).textContent())?.trim() ?? '';
    await passSecondFactorOnWeb(newbie, key, secondFactorCopy.enroll.submit);

    await page.goto('/logistica/equipo');
    await page.getByRole('link', { name: employee.fullName }).first().click();
    for (const tab of ['loads', 'notifications'] as const) {
      await page
        .getByLabel(logisticsCopy.team.member.tabSwitch(logisticsCopy.tabs[tab]), { exact: true })
        .check();
    }
    await page
      .getByLabel(logisticsCopy.permissions['offers.respond'].label, { exact: true })
      .check();
    await page.getByRole('button', { name: logisticsCopy.team.member.permissionsSubmit }).click();
    await expect(page.getByText(logisticsCopy.team.member.permissionsSaved)).toBeVisible();
  });

  await test.step('the employee accepts the offer: it waits, and they never see the margin', async () => {
    await newbie.goto(`/logistica/cargas/${loadId}`);
    const row = newbie.getByTestId(`brokered-offer-${offerId}`);
    await row.getByRole('button', { name: brokeredCopy.admin.accept, exact: true }).click();
    await confirmDialog(newbie, adminPanelCopy.confirm.acceptBrokeredOffer.confirm);
    await expect(newbie.getByTestId(`margin-waiting-${offerId}`)).toContainText(
      m.offer.waitingPill,
    );
    await expect(
      row.getByRole('button', { name: brokeredCopy.admin.accept, exact: true }),
    ).toHaveCount(0);
    await expect(newbie.getByTestId(`margin-waiting-${offerId}`)).not.toContainText('$');
    await expect(newbie.getByTestId('brokered-margin')).toHaveCount(0);
    // The employee cannot open the inbox of the principal (the RPC refuses it).
    await newbie.goto('/logistica/cargas');
    await expect(newbie.getByTestId('margin-approvals')).toHaveCount(0);
  });

  let approvalId = '';
  await test.step('the principal finds the request in Cargas, with the margin and the minimum', async () => {
    await page.goto('/logistica/cargas');
    const inbox = await desk.rpc('logistics_margin_approvals_inbox');
    expect(inbox.error).toBeNull();
    const mine = inbox.data?.find((row) => row.load_id === loadId);
    expect(mine?.status).toBe('pending');
    expect(mine?.margin_cents).toBe(100_000);
    expect(mine?.min_margin_cents).toBe(150_000);
    approvalId = mine?.approval_id ?? '';
    const card = page.getByTestId(`margin-approval-${approvalId}`);
    await expect(card).toContainText('Monterrey → Guadalajara');
    await expect(card).toContainText(employee.fullName);
    await expect(card).toContainText('$500 por debajo');
  });

  await test.step('he approves it and the load is contracted', async () => {
    const card = page.getByTestId(`margin-approval-${approvalId}`);
    await card.getByLabel(m.decide.note).fill('Cliente frecuente');
    await card.getByRole('button', { name: m.decide.approve, exact: true }).click();
    await confirmDialog(page, m.decide.approveConfirm);
    // The request leaves the inbox once it is answered.
    await expect(card).toHaveCount(0);
    const load = await desk.rpc('logistics_loads', { p_load_id: loadId, p_limit: 1 });
    expect(load.data?.[0]?.load_status).toBe('contracted');
  });

  await test.step('the employee was told, with the principal’s note', async () => {
    await newbie.goto('/logistica/notificaciones');
    await expect(newbie.getByText(m.notices.approvedTitle).first()).toBeVisible();
  });

  // Leave the minimum as it was for the other specs.
  expect((await desk.rpc('set_logistics_min_margin', { p_min_margin_cents: 0 })).error).toBeNull();
  await guest.close();
});
