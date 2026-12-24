import { expect, test } from '@playwright/test';
import {
  authCopy,
  legalCopy,
  logisticsCopy,
  logisticsHomeCopy,
  notificationsInboxCopy,
  secondFactorCopy,
} from '@transport/shared';

import { waitForConfirmationPath } from '../support/mailpit';
import {
  acceptTermsOnWeb,
  confirmDialog,
  passSecondFactorOnWeb,
  signInOnWeb,
} from '../support/web';

// Equipo de Logística (L2, L-D1, L-D7). The principal (logistica@demo.test)
// sees the seven tabs and invites an employee with a link; the employee
// creates their account, confirms the email (Mailpit), joins the team and
// enrolls the second factor; with no permission they open nothing. The
// principal gives three permissions: the employee then sees three tabs, and
// never Finanzas or Equipo (the server refuses the route). Deactivating them
// takes the access away.

const f = authCopy.fields;
const t = logisticsCopy.tabs;
const team = logisticsCopy.team;
const run = Date.now();

const employee = {
  fullName: 'Rosa Elena Quiroga',
  email: `rosa.e2e.${run}@demo.test`,
  phone: '8155550177',
  password: 'Prueba1234',
};

test('the principal invites an employee, gives permissions and deactivates them', async ({
  page,
  browser,
}) => {
  await signInOnWeb(page, 'logistica');

  await test.step('the principal sees the seven tabs, Finanzas now built', async () => {
    await expect(page).toHaveURL(/\/logistica$/u);
    for (const label of [
      t.home,
      t.loads,
      t.trips,
      t.directory,
      t.finance,
      t.team,
      notificationsInboxCopy.nav,
    ]) {
      await expect(page.getByRole('link', { name: new RegExp(label, 'u') }).first()).toBeVisible();
    }
    await page.goto('/logistica/finanzas');
    await expect(page.getByRole('heading', { name: t.finance, level: 1 })).toBeVisible();
  });

  let link = '';
  await test.step('Equipo issues a one-use link', async () => {
    await page.goto('/logistica/equipo');
    await expect(page.getByRole('heading', { name: team.title, level: 1 })).toBeVisible();
    await page.getByLabel(team.invite.nameLabel).fill(employee.fullName);
    await page.getByRole('button', { name: team.invite.submit }).click();
    const field = page.getByTestId('employee-invitation-link');
    await expect(field).toBeVisible();
    link = new URL(await field.inputValue()).pathname;
    expect(link).toMatch(/^\/invitacion\/[A-Za-z0-9_-]{43}$/u);
    await expect(page.getByText(team.pending.title)).toBeVisible();
  });

  const guest = await browser.newContext({ locale: 'es-MX', timezoneId: 'America/Mexico_City' });
  const newbie = await guest.newPage();

  await test.step('the employee creates their account and confirms the email', async () => {
    await newbie.goto(link);
    await expect(newbie.getByText(/equipo de Logística/u).first()).toBeVisible();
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
    await expect(newbie).toHaveURL(new RegExp(`${link}$`, 'u'));
  });

  let key = '';
  await test.step('they join the team and enroll the second factor', async () => {
    await newbie.getByRole('button', { name: logisticsCopy.employeeInvitation.join }).click();
    await expect(newbie).toHaveURL(/\/segundo-factor/u);
    await newbie.getByRole('button', { name: secondFactorCopy.enroll.start }).click();
    key =
      (await newbie.getByLabel(secondFactorCopy.enroll.secretLabel).textContent())?.trim() ?? '';
    expect(key).toMatch(/^[A-Z2-7]{16,}$/u);
    await passSecondFactorOnWeb(newbie, key, secondFactorCopy.enroll.submit);
  });

  await test.step('without permissions they open nothing', async () => {
    await expect(newbie).toHaveURL(/\/logistica$/u);
    await expect(newbie.getByText(logisticsCopy.noAccess.title)).toBeVisible();
    await expect(newbie.getByRole('link', { name: new RegExp(t.team, 'u') })).toHaveCount(0);
    // The link they used no longer works.
    await newbie.goto(link);
    await expect(newbie.getByText(authCopy.invitation.errors.invalid)).toBeVisible();
  });

  await test.step('the principal finds them in Equipo and gives three permissions', async () => {
    await page.goto('/logistica/equipo');
    await page.getByRole('link', { name: employee.fullName }).first().click();
    await expect(page.getByRole('heading', { name: employee.fullName, level: 1 })).toBeVisible();
    // Each tab has its switch (M1b); turning it on gives the key that opens it.
    for (const tab of ['home', 'trips', 'notifications'] as const) {
      await page
        .getByLabel(team.member.tabSwitch(logisticsCopy.tabs[tab]), { exact: true })
        .check();
    }
    await page.getByRole('button', { name: team.member.permissionsSubmit }).click();
    await expect(page.getByText(team.member.permissionsSaved)).toBeVisible();
  });

  await test.step('the employee sees three tabs and the server refuses the others', async () => {
    await newbie.goto('/logistica');
    // Inicio (L12): the board draws only what their keys read, and no finance.
    await expect(
      newbie.getByRole('link', {
        name: new RegExp(logisticsHomeCopy.tiles.activeTrips.label, 'u'),
      }),
    ).toBeVisible();
    await expect(
      newbie.getByRole('link', { name: new RegExp(logisticsHomeCopy.tiles.toQuote.label, 'u') }),
    ).toHaveCount(0);
    await expect(
      newbie.getByRole('link', { name: new RegExp(logisticsHomeCopy.tiles.revenue.label, 'u') }),
    ).toHaveCount(0);
    await expect(
      newbie.getByRole('link', { name: new RegExp(`^${t.home}`, 'u') }).first(),
    ).toBeVisible();
    await expect(
      newbie.getByRole('link', { name: new RegExp(`^${t.trips}`, 'u') }).first(),
    ).toBeVisible();
    await expect(
      newbie.getByRole('link', { name: new RegExp(notificationsInboxCopy.nav, 'u') }).first(),
    ).toBeVisible();
    for (const hidden of [t.team, t.finance, t.directory, t.loads]) {
      await expect(newbie.getByRole('link', { name: new RegExp(`^${hidden}`, 'u') })).toHaveCount(
        0,
      );
    }
    for (const path of ['/logistica/equipo', '/logistica/finanzas', '/logistica/cargas']) {
      await newbie.goto(path);
      await expect(newbie).toHaveURL(/\/logistica$/u);
    }
    await newbie.goto('/logistica/viajes');
    await expect(newbie).toHaveURL(/\/logistica\/viajes$/u);
  });

  await test.step('routes and handlers that were not granted answer denied', async () => {
    // Finance export is a route handler: without the key it must not serve the file.
    for (const format of ['csv', 'xlsx']) {
      const response = await newbie.request.get(`/logistica/finanzas/exportar?format=${format}`, {
        maxRedirects: 0,
      });
      expect(response.status()).not.toBe(200);
      expect(response.headers()['content-type'] ?? '').not.toMatch(/csv|spreadsheetml/u);
    }
    // The admin sections moved to Logística are for the owner only.
    for (const path of [
      '/logistica/ajustes',
      '/logistica/incidencias',
      '/logistica/carreteras',
      '/logistica/auditoria',
    ]) {
      await newbie.goto(path);
      await expect(newbie).not.toHaveURL(new RegExp(`${path}$`, 'u'));
    }
  });

  await test.step('revoking a permission takes effect right away', async () => {
    await page.goto('/logistica/equipo');
    await page.getByRole('link', { name: employee.fullName }).first().click();
    await expect(page.getByRole('heading', { name: employee.fullName, level: 1 })).toBeVisible();
    await page
      .getByLabel(team.member.tabSwitch(logisticsCopy.tabs.trips), { exact: true })
      .uncheck();
    await page.getByRole('button', { name: team.member.permissionsSubmit }).click();
    await expect(page.getByText(team.member.permissionsSaved)).toBeVisible();

    // No reload of the session is needed: the next request already lacks the key.
    await newbie.goto('/logistica/viajes');
    await expect(newbie).toHaveURL(/\/logistica$/u);
    await expect(newbie.getByRole('link', { name: new RegExp(`^${t.trips}`, 'u') })).toHaveCount(
      0,
    );
    // What was not revoked stays.
    await expect(
      newbie.getByRole('link', { name: new RegExp(`^${t.home}`, 'u') }).first(),
    ).toBeVisible();
  });

  await test.step('the principal deactivates them and they lose the access', async () => {
    await page.goto('/logistica/equipo');
    await page.getByRole('link', { name: employee.fullName }).first().click();
    await page.getByRole('button', { name: team.member.deactivate, exact: true }).click();
    await confirmDialog(page, team.member.deactivateConfirm);
    await expect(page.getByText(team.member.deactivated)).toBeVisible();
    await newbie.goto('/logistica');
    await expect(
      newbie.getByText(logisticsCopy.noAccess.inactiveTitle).or(newbie.getByLabel(f.identifier)),
    ).toBeVisible();
  });

  await guest.close();
});
