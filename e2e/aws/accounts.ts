import { readFileSync } from 'node:fs';

import { expect, type Page } from '@playwright/test';
import { authCopy } from '@transport/shared';

import { users } from '../support/demo';

// The demo accounts of the rehearsal on AWS (AWS11). Their Cognito users get a
// new random password on every run (infra/datacopy/rehearsal-accounts.sh),
// written to the file named by E2E_AWS_ACCOUNTS: {"<email>": "<password>"}.

export type RehearsalUser = 'ana' | 'jorge' | 'andrea' | 'hector' | 'jose' | 'luis';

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

/** Signs in on the web with Cognito and waits to leave the sign-in page. */
export async function signInOnAws(page: Page, user: RehearsalUser, next?: string): Promise<void> {
  const f = authCopy.fields;
  await page.goto(next ? `/login?next=${encodeURIComponent(next)}` : '/login');
  await page.getByLabel(f.identifier).fill(users[user]);
  await page.getByLabel(f.password, { exact: true }).fill(passwordOf(users[user]));
  await page.getByRole('button', { name: authCopy.signIn.submit }).click();
  await expect(page).not.toHaveURL(/\/login/u);
}
