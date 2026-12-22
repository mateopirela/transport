import { expect, test, type Page } from '@playwright/test';
import {
  authCopy,
  clientTeamCopy,
  freightCopy,
  loadsCopy,
  shipperCompanyCopy,
  type ClientPermission,
} from '@transport/shared';

import { waitForConfirmationPath } from '../support/mailpit';
import { acceptTermsOnWeb, confirmDialog, signInOnWeb } from '../support/web';

// Equipo of a client (N8). The main administrator (sofia.trevino@demo.test)
// invites an employee with a link and chooses what they may do; the employee
// types only an email and a password, confirms the email (Mailpit) and joins
// the company. They see what their permissions open and the server refuses the
// rest; a change of permissions and the deactivation act on their open
// session, and the history names who did what.

const c = clientTeamCopy;
const f = authCopy.fields;
const run = Date.now();
const employee = {
  fullName: 'Julia Ibarra Solís',
  email: `julia.e2e.${run}@demo.test`,
  password: 'Prueba1234',
};

const label = (perm: ClientPermission) => c.permissions[perm].label;
const box = (page: Page, perm: ClientPermission) =>
  page.getByRole('checkbox', { name: new RegExp(`^${label(perm)}`, 'u') });
const nav = (page: Page, name: string) => page.getByRole('link', { name, exact: true });

test('a client invites an employee, limits them, deactivates them and reads the history', async ({
  page,
  browser,
}) => {
  await signInOnWeb(page, 'sofia');
  let link = '';

  await test.step('the main administrator invites an employee with two permissions', async () => {
    await nav(page, c.nav).first().click();
    await expect(page.getByRole('heading', { name: c.title, level: 1 })).toBeVisible();
    await page.getByLabel(c.invite.nameLabel).fill(employee.fullName);
    await box(page, 'loads.send').check();
    // The permission it needs comes with it.
    await expect(box(page, 'loads.view')).toBeChecked();
    await page.getByRole('button', { name: c.invite.submit }).click();
    const field = page.getByTestId('client-invitation-link');
    await expect(field).toBeVisible();
    link = new URL(await field.inputValue()).pathname;
    expect(link).toMatch(/^\/invitacion\/[A-Za-z0-9_-]{43}$/u);
    await expect(page.getByText(c.pending.title)).toBeVisible();
    // The form is empty for the next employee.
    await expect(page.getByLabel(c.invite.nameLabel)).toHaveValue('');
    await expect(box(page, 'loads.send')).not.toBeChecked();
  });

  const guest = await browser.newContext({ locale: 'es-MX', timezoneId: 'America/Mexico_City' });
  const newbie = await guest.newPage();

  await test.step('the employee types an email and a password, and joins', async () => {
    await newbie.goto(link);
    await expect(newbie.getByLabel(f.phone)).toHaveCount(0);
    await expect(newbie.getByLabel(f.fullName)).toHaveCount(0);
    await newbie.getByLabel(f.email).fill(employee.email);
    await newbie.getByLabel(f.password, { exact: true }).fill(employee.password);
    await newbie.getByLabel(f.passwordConfirmation).fill(employee.password);
    await acceptTermsOnWeb(newbie);
    await newbie.getByRole('button', { name: c.landing.submit }).click();
    await expect(newbie.getByText(c.landing.checkEmail)).toBeVisible();
    await newbie.goto(await waitForConfirmationPath(employee.email));
    await expect(newbie).toHaveURL(new RegExp(`${link}$`, 'u'));
    await newbie.getByRole('button', { name: c.landing.join }).click();
    await expect(newbie).toHaveURL(/\/cliente$/u);
    // The link worked once.
    await newbie.goto(link);
    await expect(newbie.getByText(authCopy.invitation.errors.invalid)).toBeVisible();
  });

  await test.step('they open loads and nothing else', async () => {
    await newbie.goto('/cliente');
    await expect(nav(newbie, loadsCopy.nav.loads).first()).toBeVisible();
    await expect(nav(newbie, loadsCopy.nav.newLoad).first()).toBeVisible();
    for (const hidden of [freightCopy.portfolio.title, shipperCompanyCopy.nav, c.nav]) {
      await expect(nav(newbie, hidden)).toHaveCount(0);
    }
    for (const path of ['equipo', 'cartera', 'empresa', 'viajes']) {
      await newbie.goto(`/cliente/${path}`);
      await expect(newbie).toHaveURL(/\/cliente$/u);
    }
    await newbie.goto('/cliente/cargas/nueva');
    await expect(newbie).toHaveURL(/\/cliente\/cargas\/nueva$/u);
  });

  await test.step('the administrator changes the permissions and it acts at once', async () => {
    await page.goto('/cliente/equipo');
    await page.getByRole('link', { name: employee.fullName, exact: true }).click();
    await expect(page.getByRole('heading', { name: employee.fullName, level: 1 })).toBeVisible();
    // Clearing "Ver cargas" clears what depended on it.
    await box(page, 'loads.view').uncheck();
    await expect(box(page, 'loads.send')).not.toBeChecked();
    await box(page, 'payments.view').check();
    await page.getByRole('button', { name: c.member.submit }).click();
    await expect(page.getByText(c.member.saved)).toBeVisible();
    // The boxes keep what was saved, so the next save starts from it.
    await expect(box(page, 'payments.view')).toBeChecked();
    await expect(box(page, 'loads.view')).not.toBeChecked();
    await newbie.goto('/cliente/cargas');
    await expect(newbie).toHaveURL(/\/cliente$/u);
    await newbie.goto('/cliente/cartera');
    await expect(newbie).toHaveURL(/\/cliente\/cartera$/u);
  });

  await test.step('the main administrator cannot be changed', async () => {
    await page.goto('/cliente/equipo');
    await page
      .getByRole('link', { name: new RegExp(c.members.you.replace(/[()]/gu, '\\$&'), 'u') })
      .click();
    await expect(page.getByText(c.member.principalNotice)).toBeVisible();
    await expect(page.getByRole('button', { name: c.member.deactivate })).toHaveCount(0);
    await expect(page.getByRole('button', { name: c.member.submit })).toHaveCount(0);
  });

  await test.step('deactivating cuts the open session and a new sign-in', async () => {
    await page.goto('/cliente/equipo');
    await page.getByRole('link', { name: employee.fullName, exact: true }).click();
    await page.getByRole('button', { name: c.member.deactivate, exact: true }).click();
    await confirmDialog(page, c.member.deactivateConfirm);
    await expect(page.getByText(c.member.deactivated)).toBeVisible();
    await newbie.goto('/cliente/cartera');
    await expect(newbie).not.toHaveURL(/\/cliente/u);
    const again = await browser.newPage();
    await signInOnWeb(again, { email: employee.email, password: employee.password });
    await expect(again).toHaveURL(/\/acceso-desactivado$/u);
    await expect(again.getByRole('heading', { name: c.disabled.title })).toBeVisible();
    await again.close();
  });

  await test.step('the history says who did what', async () => {
    await page.goto('/cliente/equipo');
    const history = page.getByRole('region', { name: c.history.title });
    for (const text of [
      `invitó a ${employee.fullName}`,
      `${employee.fullName} se unió al equipo`,
      `cambió los permisos de ${employee.fullName}`,
      `desactivó a ${employee.fullName}`,
    ]) {
      await expect(history.getByText(text).first()).toBeVisible();
    }
  });
  await guest.close();
});
