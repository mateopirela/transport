import { expect, test } from '@playwright/test';
import { logisticsOwnerCopy } from '@transport/shared';

import { signInAs, signInAsStaff } from '../support/actors';
import { ids } from '../support/demo';
import { signInOnWeb } from '../support/web';

// Logística (L3): who is in charge of a brokered load, and the history of the
// team. The principal gives the seed's brokered load to a person from its own
// screen; the client and the carrier never read the assignment, and the history
// of someone who is not an employee does not exist.

const c = logisticsOwnerCopy.responsible;

test('the principal puts someone in charge of a load and clears it', async ({ page }) => {
  await signInOnWeb(page, 'logistica');
  const loadPath = `/logistica/cargas/${ids.brokeredLoad}`;
  await page.goto(loadPath);

  const select = page.getByLabel(c.label);
  await expect(select).toHaveValue('');
  await select.selectOption({ label: 'Logística Demo' });
  await page.getByRole('button', { name: c.save }).click();
  await expect(page.getByText(c.saved)).toBeVisible();

  await page.goto(loadPath);
  await expect(page.getByLabel(c.label)).toHaveText(/Logística Demo/u);
  await expect(page.getByLabel(c.label)).not.toHaveValue('');

  await test.step('it is Logística’s alone: the client reads no assignment', async () => {
    const sofia = await signInAs('sofia');
    const { data } = await sofia.from('load_responsibles').select('load_id');
    expect(data).toEqual([]);
  });

  await test.step('the principal clears it', async () => {
    await page.getByLabel(c.label).selectOption({ label: c.none });
    await page.getByRole('button', { name: c.save }).click();
    await expect(page.getByText(c.cleared)).toBeVisible();
    const logistics = await signInAsStaff('logistica');
    const { data } = await logistics.from('load_responsibles').select('load_id');
    expect(data).toEqual([]);
  });
});

test('the history of a person who is not an employee is not found', async ({ page }) => {
  await signInOnWeb(page, 'logistica');
  // The principal himself is not an employee: the RPC answers "not found".
  await page.goto('/logistica/equipo/5eed0001-0000-4000-8000-000000000015/actividad');
  await expect(page.getByText('This page could not be found.')).toBeVisible();
  await page.goto('/logistica/equipo/not-a-uuid/actividad');
  await expect(page.getByText('This page could not be found.')).toBeVisible();
});

// Platform administration moves into Logística: the principal opens settings,
// incidents, roads and the audit trail from /logistica, with no admin session.
const ownerAdminSections = [
  { name: 'settings', path: '/logistica/ajustes' },
  { name: 'incidents', path: '/logistica/incidencias' },
  { name: 'roads', path: '/logistica/carreteras' },
  { name: 'audit', path: '/logistica/auditoria' },
] as const;

for (const section of ownerAdminSections) {
  test(`the principal opens ${section.name} from Logística without an admin session`, async ({
    page,
  }) => {
    await signInOnWeb(page, 'logistica');
    await page.goto(section.path);

    // It stays under /logistica: no redirect to the admin area or to sign-in.
    await expect(page).toHaveURL(new RegExp(`${section.path}$`, 'u'));
    await expect(page.getByText('This page could not be found.')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });
}

test('the admin area is not what serves the principal’s administration', async ({ page }) => {
  await signInOnWeb(page, 'logistica');
  await page.goto('/logistica/ajustes');
  await expect(page).not.toHaveURL(/\/admin(\/|$)/u);
  await page.goto('/logistica/auditoria');
  await expect(page).not.toHaveURL(/\/admin(\/|$)/u);
});
