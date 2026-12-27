import { expect, test } from '@playwright/test';
import {
  authCopy,
  carrierWebCopy,
  invitationUrl,
  legalCopy,
  onboardingStepsCopy,
} from '@transport/shared';

import { signInAs } from '../support/actors';
import { baseURL } from '../support/env';
import { carrierName } from '../support/demo';
import { waitForConfirmationPath } from '../support/mailpit';
import { acceptTermsOnWeb, signInOnWeb } from '../support/web';

// Invitation links (G1b, G2): Jorge, the Gerente of Transportes Regios,
// issues the links through the same RPC as the app (create_invitation); the
// invited people open them on the web.
//   * A Coordinador creates their account, confirms the email (Mailpit) and
//     joins the company from the same link.
//   * An Operador creates their account with a phone (Edge Function
//     redeem-invitation) and then signs in with that phone.
//   * An operator invited by José, the hombre-camión whose company registered
//     no business unit, never reads the name of its internal unit (T4, D19-E1).

const f = authCopy.fields;
const c = authCopy.invitation;

/** "Regional Monterrey", the second business unit of TRN (supabase/seed.sql). */
const REGIONAL_MONTERREY = '5eed0009-0000-4000-8000-000000000002';

const run = Date.now();

async function issueLink(kind: 'coordinator' | 'operator'): Promise<string> {
  const jorge = await signInAs('jorge');
  const { data, error } = await jorge.rpc('create_invitation', {
    p_kind: kind,
    p_business_unit_ids: [REGIONAL_MONTERREY],
  });
  const token = data?.[0]?.token;
  if (error || !token) throw new Error(`create_invitation failed: ${error?.message ?? 'no row'}`);
  return new URL(invitationUrl(baseURL, token)).pathname;
}

test('a coordinator joins Transportes Regios from a link', async ({ page }) => {
  const coordinator = {
    fullName: 'Sofía Treviño',
    email: `sofia.e2e.${run}@demo.test`,
    phone: '8155550101',
    password: 'Prueba1234',
  };
  const link = await issueLink('coordinator');

  await test.step('the preview shows the company and the unit', async () => {
    await page.goto(link);
    await expect(page.getByText(/te invita como Coordinador/u)).toContainText(carrierName);
    await expect(page.getByText('Regional Monterrey')).toBeVisible();
  });

  await test.step('create the account and confirm the email', async () => {
    await page.getByLabel(f.fullName).fill(coordinator.fullName);
    await page.getByLabel(f.email).fill(coordinator.email);
    await page.getByLabel(f.phone).fill(coordinator.phone);
    await page.getByLabel(f.password, { exact: true }).fill(coordinator.password);
    await page.getByLabel(f.passwordConfirmation).fill(coordinator.password);
    // I1: the terms checkbox is required.
    await page.getByRole('button', { name: c.coordinator.submit }).click();
    await expect(page.getByText(legalCopy.acceptTerms.required)).toBeVisible();
    // The form keeps what was typed except the passwords.
    await page.getByLabel(f.password, { exact: true }).fill(coordinator.password);
    await page.getByLabel(f.passwordConfirmation).fill(coordinator.password);
    await acceptTermsOnWeb(page);
    await page.getByRole('button', { name: c.coordinator.submit }).click();
    await expect(page.getByText(c.coordinator.checkEmail)).toBeVisible();

    await page.goto(await waitForConfirmationPath(coordinator.email));
    await expect(page).toHaveURL(new RegExp(`${link}$`, 'u'));
  });

  await test.step('join the company', async () => {
    await page.getByRole('button', { name: c.coordinator.join }).click();
    // R3 (D43): the invitation ends in step 4 of the Coordinador, the units
    // of their business units with their documents.
    await expect(page).toHaveURL(/\/transportista\/flota\/unidades\?paso=4$/u);
    await expect(page.getByText(carrierWebCopy.nav.home).first()).toBeVisible();
    await expect(
      page.getByText(onboardingStepsCopy.descriptions.profile.coordinator),
    ).toBeVisible();
  });

  await test.step('step 5: the documents of the trucks and operators of the unit', async () => {
    const steps = onboardingStepsCopy.coordinator;
    await page.getByRole('link', { name: onboardingStepsCopy.next }).click();
    await expect(page).toHaveURL(/\/transportista\/flota\/unidades\?paso=5$/u);
    await expect(page.getByText(steps.verification)).toBeVisible();
    // Iván Garza drives for Regional Monterrey (seed): his documents are approved.
    const ivan = page.getByRole('region', { name: steps.operator('Iván Garza') });
    await expect(ivan).toBeVisible();
    await expect(ivan.getByText(onboardingStepsCopy.nextAction.approved).first()).toBeVisible();
    await page.getByRole('link', { name: onboardingStepsCopy.back }).click();
    await expect(page).toHaveURL(/\/transportista\/flota\/unidades\?paso=4$/u);
  });

  await test.step('the link cannot be used twice', async () => {
    await page.goto(link);
    await expect(page.getByText(c.errors.invalid)).toBeVisible();
  });
});

test('an operator creates their account by phone and signs in with it', async ({ page }) => {
  // A different phone on every run: a phone has one account.
  const phone = `81${String(run).slice(-8)}`;
  const operator = { fullName: 'Mario Garza', phone, password: 'Prueba1234' };
  const link = await issueLink('operator');

  await test.step('create the account from the link', async () => {
    await page.goto(link);
    await expect(page.getByText(/te invita como Operador/u)).toContainText(carrierName);
    await page.getByLabel(f.fullName).fill(operator.fullName);
    await page.getByLabel(f.phone).fill(operator.phone);
    await page.getByLabel(f.password, { exact: true }).fill(operator.password);
    await page.getByLabel(f.passwordConfirmation).fill(operator.password);
    await acceptTermsOnWeb(page);
    await page.getByRole('button', { name: c.operator.submit }).click();
    await expect(page.getByText(c.operator.doneTitle)).toBeVisible();
    await expect(page.getByRole('link', { name: c.operator.openApp })).toBeVisible();
  });

  await test.step('the link cannot be used twice', async () => {
    await page.goto(link);
    await expect(page.getByText(c.errors.invalid)).toBeVisible();
  });

  await test.step('sign in with the phone (the web sends operators to the app)', async () => {
    await signInOnWeb(page, { phone: `+52 ${operator.phone}`, password: operator.password });
    await expect(page).toHaveURL(/\/solo-app/u);
  });
});

test('an invitation to a company without business units names no unit', async ({ page }) => {
  // José's company only has its internal unit (supabase/seed.sql), which no
  // screen names: the preview has the other rows and none for the unit.
  const jose = await signInAs('jose');
  const units = await jose.from('business_units').select('id, is_default').is('archived_at', null);
  if (units.error) throw new Error(`business_units failed: ${units.error.message}`);
  expect(units.data.map((unit) => unit.is_default)).toEqual([true]);
  const { data, error } = await jose.rpc('create_invitation', {
    p_kind: 'operator',
    p_business_unit_ids: units.data.map((unit) => unit.id),
  });
  const invitation = data?.[0];
  if (error || !invitation) {
    throw new Error(`create_invitation failed: ${error?.message ?? 'no row'}`);
  }

  await page.goto(new URL(invitationUrl(baseURL, invitation.token)).pathname);
  await expect(page.getByText(/te invita como Operador/u)).toBeVisible();
  await expect(page.getByText(c.expiresLabel)).toBeVisible();
  await expect(page.getByText(c.operator.unit, { exact: true })).toHaveCount(0);
  await expect(page.getByText('Principal')).toHaveCount(0);

  // Nobody redeems it: revoked, so the demo data stays as it was.
  const revoked = await jose.rpc('revoke_invitation', {
    p_invitation_id: invitation.invitation_id,
  });
  if (revoked.error) throw new Error(`revoke_invitation failed: ${revoked.error.message}`);
  await page.reload();
  await expect(page.getByText(c.errors.invalid)).toBeVisible();
});
