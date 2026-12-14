import { expect, test } from '@playwright/test';
import { authCopy, authErrors } from '@transport/shared';

import { signInOnAws } from './accounts';

// The account screens with Cognito (AWS12) in the rehearsal on AWS: what
// can be checked without reading an email. Nothing here creates an account
// or sends a code to a real address.

test('the access screens know Cognito is configured', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByText(authErrors.notConfigured)).toHaveCount(0);
});

test('recovery asks for the code without saying whether the account exists', async ({ page }) => {
  await page.goto('/recuperar');
  // example.invalid never receives mail; Cognito answers like for any email.
  await page.getByLabel(authCopy.fields.email).fill('nadie@example.invalid');
  await page.getByRole('button', { name: authCopy.forgotPassword.submit }).click();
  await expect(page).toHaveURL(/\/recuperar\/codigo$/u);
  await expect(page.getByLabel(authCopy.fields.emailCode)).toBeVisible();
});

test('the code screens without a pending step send back to the start', async ({ page }) => {
  await page.goto('/login/codigo');
  await expect(page.getByText(authCopy.signInCode.noChallenge)).toBeVisible();
  await page.goto('/verificar-correo');
  await expect(page.getByText(authCopy.emailCode.noPending).first()).toBeVisible();
});

test('a signed-in account still reaches its panel after the account sync', async ({ page }) => {
  // signInOnAws fails if cognito_sync_account refused the account.
  await signInOnAws(page, 'ana');
  await expect(page).toHaveURL(/\/cliente/u);
});
