import { readFileSync } from 'node:fs';

import { expect, type Page } from '@playwright/test';
import { authCopy, secondFactorCopy } from '@transport/shared';

import { users } from '../support/demo';
import { unusedCode } from '../support/totp';

// The demo accounts of the rehearsal on AWS (AWS11). Their Cognito users get a
// new random password on every run (infra/datacopy/rehearsal-accounts.sh),
// written to the file named by E2E_AWS_ACCOUNTS: {"<email>": "<password>"}.

export type RehearsalUser =
  'admin' | 'adminNew' | 'ana' | 'jorge' | 'andrea' | 'hector' | 'jose' | 'luis';

let passwords: Record<string, string> | undefined;

function passwordOf(email: string): string {
  if (!passwords) {
    const file = process.env.E2E_AWS_ACCOUNTS?.trim();
    if (!file) throw new Error('Set E2E_AWS_ACCOUNTS (infra/datacopy/rehearsal-accounts.sh).');
    passwords = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>;
  }
  const password = passwords[email];
  if (!password) throw new Error(`No rehearsal password for ${email}.`);
  return password;
}

/** Types the email and the password on /login and sends them. */
export async function submitSignIn(
  page: Page,
  account: { email: string; password: string },
  next?: string,
): Promise<void> {
  const f = authCopy.fields;
  await page.goto(next ? `/login?next=${encodeURIComponent(next)}` : '/login');
  await page.getByLabel(f.identifier).fill(account.email);
  await page.getByLabel(f.password, { exact: true }).fill(account.password);
  await page.getByRole('button', { name: authCopy.signIn.submit }).click();
}

/** The email and this run's password of a rehearsal account. */
export function rehearsalAccount(user: RehearsalUser): { email: string; password: string } {
  return { email: users[user], password: passwordOf(users[user]) };
}

/** Signs in on the web with Cognito and waits to leave the sign-in page. */
export async function signInOnAws(page: Page, user: RehearsalUser, next?: string): Promise<void> {
  await submitSignIn(page, rehearsalAccount(user), next);
  await expect(page).not.toHaveURL(/\/login/u);
}

/**
 * On /segundo-factor, an admin without an authenticator app: enrolls one,
 * signs in again with its code (Cognito only gives aal2 that way) and lands on
 * `next`. The key is on the screen: only in files with screenshots off.
 */
export async function enrollSecondFactorOnAws(
  page: Page,
  account: { email: string; password: string },
  next: string,
): Promise<void> {
  const c = secondFactorCopy;
  await expect(page).toHaveURL(/\/segundo-factor/u);
  await page.getByRole('button', { name: c.enroll.start }).click();
  const key = (await page.getByLabel(c.enroll.secretLabel).textContent())?.trim() ?? '';
  // Not expect(key): a failure would print the key in the public log.
  if (!/^[A-Z2-7]{16,}$/u.test(key)) throw new Error('The enrollment shows no base32 key.');
  await page.getByLabel(c.codeLabel).fill(await unusedCode(key));
  await page.getByRole('button', { name: c.enroll.submit }).click();

  // Cognito signs the account out: aal2 only comes from a sign-in with the code.
  await expect(page).toHaveURL(/\/login\?/u);
  await submitSignIn(page, account, next);
  await expect(page).toHaveURL(/\/login\/codigo/u);
  await page.getByLabel(c.codeLabel).fill(await unusedCode(key));
  await page.getByRole('button', { name: c.challenge.submit }).click();
  await expect(page).toHaveURL((url) => url.pathname === next);
}
