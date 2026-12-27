import { randomBytes, randomInt } from 'node:crypto';

import { expect, test, type Page } from '@playwright/test';
import { authCopy, managerCompanyCopy, phoneAuthEmail } from '@transport/shared';

import { carrierName, users } from '../support/demo';
import { acceptTermsOnWeb } from '../support/web';
import { signInOnAws, submitSignIn } from './accounts';
import { confirmSimulatorAccount, deleteRehearsalAccount, simulatorEmail } from './cognito-admin';

// Invitation links with the accounts in Cognito (AWS22): a new operator by
// phone, an operator who gets a new password and a coordinator by email. The
// staff issues the links on the web, as in production. Passwords are typed:
// no screenshots (the report is an artifact of a public repository).
test.use({ screenshot: 'off' });

const m = managerCompanyCopy;
const f = authCopy.fields;
const c = authCopy.invitation;
const run = Date.now();
const newPassword = () => `Re${randomBytes(12).toString('hex')}1`;

/** The link shown once after "Generar…", as a path of this web. */
async function issuedLink(page: Page): Promise<string> {
  const field = page.getByTestId('invitation-link');
  await expect(field).toHaveValue(/\/invitacion\//u);
  return new URL(await field.inputValue()).pathname;
}

async function fillOperator(page: Page, operator: { phone: string; password: string }) {
  await page.getByLabel(f.fullName).fill('Ensayo Operador');
  await page.getByLabel(f.phone).fill(operator.phone);
  await page.getByLabel(f.password, { exact: true }).fill(operator.password);
  await page.getByLabel(f.passwordConfirmation).fill(operator.password);
  await acceptTermsOnWeb(page);
}

test.describe('a new operator', () => {
  // 81 0000 XXXX: the only phones cognito-admin.ts may delete.
  const phone = `810000${String(randomInt(10_000)).padStart(4, '0')}`;
  let submitted = false;

  test.afterAll(async () => {
    if (submitted) await deleteRehearsalAccount(phoneAuthEmail(`+52${phone}`));
  });

  test('creates one account from the link, which works once, and signs in by phone', async ({
    page,
    browser,
  }) => {
    const operator = { phone, password: newPassword() };
    await signInOnAws(page, 'hector');
    await page.goto('/transportista/flota/operadores/invitar');
    await page.getByRole('button', { name: m.operators.invite }).click();
    const link = await issuedLink(page);

    // Two people open the same link before anybody uses it.
    const context = await browser.newContext();
    const visitor = await context.newPage();
    const late = await context.newPage();
    for (const tab of [visitor, late]) {
      await tab.goto(link);
      await expect(tab.getByText(/te invita como Operador/u)).toContainText(carrierName);
    }

    await fillOperator(visitor, operator);
    const call = visitor.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === '/functions/v1/redeem-invitation',
    );
    submitted = true;
    await visitor.getByRole('button', { name: c.operator.submit }).click();
    expect((await call).status()).toBe(200);
    await expect(visitor.getByText(c.operator.doneTitle)).toBeVisible();

    await fillOperator(late, operator);
    await late.getByRole('button', { name: c.operator.submit }).click();
    await expect(late.getByText(c.errors.invalid)).toBeVisible();

    // Cognito and Postgres agree on who it is: an operator of the company.
    await submitSignIn(visitor, { email: `+52 ${phone}`, password: operator.password });
    await expect(visitor).toHaveURL(/\/solo-app/u);
    await context.close();

    // A second link for the same phone: refused, and still good for another.
    await page.getByRole('button', { name: m.invitationLink.generate }).click();
    await expect(page.getByTestId('invitation-link')).not.toHaveValue(new RegExp(link, 'u'));
    const second = await issuedLink(page);
    const otherContext = await browser.newContext();
    const other = await otherContext.newPage();
    await other.goto(second);
    await fillOperator(other, { phone, password: newPassword() });
    await other.getByRole('button', { name: c.operator.submit }).click();
    await expect(other.getByText(c.errors.phoneTaken)).toBeVisible();
    await other.reload();
    await expect(other.getByText(/te invita como Operador/u)).toBeVisible();
    await otherContext.close();
  });
});

test('an operator who never moved to Cognito gets a new password from a link', async ({
  page,
  browser,
}) => {
  // Raúl is in the copied database and has no rehearsal password: the first
  // run creates his Cognito account, the next ones change its password.
  await signInOnAws(page, 'hector');
  await page.goto('/transportista/flota/operadores');
  await page
    .getByRole('row', { name: /Raúl Méndez/u })
    .getByRole('link')
    .click();
  await page.getByRole('button', { name: m.operators.resetAccess }).click();
  const link = await issuedLink(page);

  const context = await browser.newContext();
  const raul = await context.newPage();
  const password = newPassword();
  await raul.goto(link);
  await raul.getByLabel(f.newPassword).fill(password);
  await raul.getByLabel(f.passwordConfirmation).fill(password);
  await raul.getByRole('button', { name: c.reset.submit }).click();
  await expect(raul.getByText(c.reset.doneTitle)).toBeVisible();
  await raul.goto(link);
  await expect(raul.getByText(c.errors.invalid)).toBeVisible();
  await submitSignIn(raul, { email: users.raul, password });
  await expect(raul).toHaveURL(/\/solo-app/u);
  await context.close();
});

test.describe('a coordinator', () => {
  const email = simulatorEmail(`aws22-${run}`);
  let submitted = false;

  test.afterAll(async () => {
    if (submitted) await deleteRehearsalAccount(email);
  });

  test('registers from the link and joins the company', async ({ page, browser }) => {
    const password = newPassword();
    await signInOnAws(page, 'jorge');
    await page.goto('/transportista/flota/coordinadores/invitar');
    await page.getByLabel('Regional Monterrey').check();
    await page.getByRole('button', { name: m.coordinators.invite }).click();
    const link = await issuedLink(page);

    const context = await browser.newContext();
    const visitor = await context.newPage();
    await visitor.goto(link);
    await expect(visitor.getByText(/te invita como Coordinador/u)).toContainText(carrierName);
    await visitor.getByLabel(f.fullName).fill('Ensayo Coordinador');
    await visitor.getByLabel(f.email).fill(email);
    await visitor.getByLabel(f.phone).fill('8155550101');
    await visitor.getByLabel(f.password, { exact: true }).fill(password);
    await visitor.getByLabel(f.passwordConfirmation).fill(password);
    await acceptTermsOnWeb(visitor);
    submitted = true;
    await visitor.getByRole('button', { name: c.coordinator.submit }).click();
    await expect(visitor).toHaveURL(/\/verificar-correo$/u);

    // Nobody reads that mailbox: the job confirms the account instead.
    await confirmSimulatorAccount(email);
    await submitSignIn(visitor, { email, password }, link);
    await expect(visitor).toHaveURL(new RegExp(`${link}$`, 'u'));
    await visitor.getByRole('button', { name: c.coordinator.join }).click();
    await expect(visitor).toHaveURL(/\/transportista\/flota\/unidades\?paso=4$/u);
    await visitor.goto(link);
    await expect(visitor.getByText(c.errors.invalid)).toBeVisible();
    await context.close();
  });
});
