import { randomBytes } from 'node:crypto';

import { expect, test } from '@playwright/test';
import { adminCopy, authCopy, secondFactorCopy } from '@transport/shared';

import { testMoralRfc } from '../support/data';
import { unusedCode } from '../support/totp';
import { acceptTermsOnWeb, sameAddressAsFiscal } from '../support/web';
import { rehearsalAccount, submitSignIn } from './accounts';
import { confirmSimulatorAccount, deleteRehearsalAccount, simulatorEmail } from './cognito-admin';

// The accounts the rehearsal writes in Cognito (AWS18): one that registers on
// the web and asks for a new password, and the admin's authenticator app.
// They type passwords and show an authenticator key: no screenshots, because
// the report is an artifact of a public repository.
test.use({ screenshot: 'off' });

const run = Date.now();

test.describe('sign-up and recovery', () => {
  const email = simulatorEmail(`aws18-${run}`);
  let submitted = false;

  test.afterAll(async () => {
    if (submitted) await deleteRehearsalAccount(email);
  });

  test('an account registers in Cognito, gets its company, and asks for a new password', async ({
    page,
    browser,
  }) => {
    const f = authCopy.fields;
    const account = { email, password: `Re${randomBytes(12).toString('hex')}1` };
    const person = 'Ensayo Registro';

    await page.goto('/registro');
    await page.getByLabel(f.fullName).fill(person);
    await page.getByLabel(f.phone).fill('8112345678');
    await page.getByLabel(f.email).fill(account.email);
    await page.getByLabel(f.password, { exact: true }).fill(account.password);
    await page.getByLabel(f.passwordConfirmation).fill(account.password);
    await page.getByRole('button', { name: authCopy.signUp.next }).click();
    await page.getByLabel(f.personTypeMoral).check();
    await page.getByLabel(f.legalName).fill(`Ensayo AWS ${run}, S.A. de C.V.`);
    await page.getByLabel(f.rfc).fill(testMoralRfc(run));
    await page.getByLabel(f.legalRepresentativeName).fill(person);
    await page.getByLabel(f.fiscalStreet).fill('Av. Constitución');
    await page.getByLabel(f.fiscalExteriorNumber).fill('400');
    await page.getByLabel(f.fiscalNeighborhood).fill('Centro');
    await page.getByLabel(f.fiscalPostalCode).fill('64000');
    await page.getByLabel(f.fiscalMunicipality).fill('Monterrey');
    await page.getByLabel(f.fiscalState).selectOption('Nuevo León');
    await sameAddressAsFiscal(page);
    await acceptTermsOnWeb(page);
    // Before the click: Cognito has the account before the page changes.
    submitted = true;
    await page.getByRole('button', { name: authCopy.signUp.submit }).click();
    await expect(page).toHaveURL(/\/verificar-correo$/u);

    // Cognito sent a code and refuses another one.
    await page.getByLabel(f.emailCode).fill('000000');
    await page.getByRole('button', { name: authCopy.emailCode.submit }).click();
    await expect(page.getByText(authCopy.emailCode.wrongCode)).toBeVisible();

    // Nobody reads that mailbox: the job confirms the account instead.
    await confirmSimulatorAccount(account.email);
    await submitSignIn(page, account);
    // cognito_sync_account created the profile and registered the company.
    await expect(page).toHaveURL(/\/cuenta-en-revision/u);

    const other = await browser.newContext();
    const recovery = await other.newPage();
    await recovery.goto('/recuperar');
    await recovery.getByLabel(f.email).fill(account.email);
    await recovery.getByRole('button', { name: authCopy.forgotPassword.submit }).click();
    await expect(recovery).toHaveURL(/\/recuperar\/codigo$/u);
    // Cognito says where it sent the code, masked: the code really went out.
    await expect(recovery.getByText(/s\*+@s\*+/u)).toBeVisible();
    await recovery.getByLabel(f.emailCode).fill('000000');
    const newPassword = `Re${randomBytes(12).toString('hex')}2`;
    await recovery.getByLabel(f.newPassword, { exact: true }).fill(newPassword);
    await recovery.getByLabel(f.passwordConfirmation).fill(newPassword);
    await recovery.getByRole('button', { name: authCopy.recoveryCode.submit }).click();
    await expect(recovery.getByText(authCopy.emailCode.wrongCode)).toBeVisible();
    await other.close();
  });
});

test('admin: enrolls an authenticator app and only enters the panel with its code', async ({
  page,
}) => {
  const c = secondFactorCopy;
  const admin = rehearsalAccount('admin');

  // The password alone opens only the enrollment.
  await submitSignIn(page, admin);
  await expect(page).toHaveURL(/\/segundo-factor/u);
  await page.goto('/admin/usuarios');
  await expect(page).toHaveURL(/\/segundo-factor\?next=%2Fadmin%2Fusuarios$/u);
  await page.getByRole('button', { name: c.enroll.start }).click();
  const key = (await page.getByLabel(c.enroll.secretLabel).textContent())?.trim() ?? '';
  // Not expect(key): a failure would print the key in the public log.
  if (!/^[A-Z2-7]{16,}$/u.test(key)) throw new Error('The enrollment shows no base32 key.');
  await page.getByLabel(c.codeLabel).fill(await unusedCode(key));
  await page.getByRole('button', { name: c.enroll.submit }).click();

  // Cognito signs the account out: aal2 only comes from a sign-in with the code.
  await expect(page).toHaveURL(/\/login\?/u);
  await submitSignIn(page, admin, '/admin/usuarios');
  await expect(page).toHaveURL(/\/login\/codigo/u);
  await page.getByLabel(c.codeLabel).fill(await unusedCode(key));
  await page.getByRole('button', { name: c.challenge.submit }).click();
  await expect(page).toHaveURL(/\/admin\/usuarios$/u);
  await expect(page.getByRole('heading', { name: adminCopy.users.title })).toBeVisible();
  // admin_list_users answered: the seed's accounts are in the list.
  await expect(page.getByText('ana.garza@demo.test').first()).toBeVisible();
});
