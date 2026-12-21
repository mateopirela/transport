import { expect, test } from '@playwright/test';
import { logisticsHomeCopy } from '@transport/shared';

import { signInAs, signInAsStaff } from '../support/actors';
import { signInOnWeb } from '../support/web';

// Inicio de Logística (L12, L-D1, L-D2). The principal lands on the board with
// the counts of loads and trips, the urgent loads and the month's finance
// figures; each tile leads to its list already filtered. What an employee sees
// by key (counts null, no finance) is in the pgTAP suite 105 and, for the
// employee who reads trips, in logistics-team.spec.ts.

const c = logisticsHomeCopy;

test('the principal reads the board and each tile opens its list', async ({ page }) => {
  await signInOnWeb(page, 'logistica');
  await expect(page).toHaveURL(/\/logistica$/u);
  await expect(page.getByRole('heading', { name: c.title, level: 1 })).toBeVisible();

  await test.step('the counts of loads and trips, and the urgent panel', async () => {
    for (const key of [
      'toQuote',
      'quotesWaiting',
      'pendingOffers',
      'activeTrips',
      'openIncidents',
    ] as const) {
      await expect(
        page.getByRole('link', { name: new RegExp(c.tiles[key].label, 'u') }),
      ).toBeVisible();
    }
    await expect(page.getByRole('heading', { name: c.urgent.title, level: 2 })).toBeVisible();
  });

  await test.step('the principal alone reads the month’s revenue and margin', async () => {
    await expect(page.getByRole('heading', { name: c.sections.finance, level: 2 })).toBeVisible();
    await expect(
      page.getByRole('link', { name: new RegExp(c.tiles.revenue.label, 'u') }),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: new RegExp(c.tiles.margin.label, 'u') }),
    ).toBeVisible();
  });

  await test.step('one primary on the screen: the link to Cargas', async () => {
    await expect(page.getByRole('link', { name: c.openLoads, exact: true })).toBeVisible();
  });

  await test.step('a tile opens its list with the stage chosen', async () => {
    await page.getByRole('link', { name: new RegExp(c.tiles.toQuote.label, 'u') }).click();
    await expect(page).toHaveURL(/\/logistica\/cargas\?etapa=toQuote$/u);
  });
});

test('the board gives its counts to the principal and nothing to who is not Logística', async () => {
  const logistics = await signInAsStaff('logistica');
  const { data, error } = await logistics.rpc('logistics_home');
  expect(error).toBeNull();
  expect(data?.[0]?.to_quote).not.toBeNull();
  expect(data?.[0]?.active_trips).not.toBeNull();
  const { data: urgent, error: urgentError } = await logistics.rpc('logistics_home_urgent_loads', {
    p_limit: 5,
  });
  expect(urgentError).toBeNull();
  expect(Array.isArray(urgent)).toBe(true);
  const sofia = await signInAs('sofia');
  expect((await sofia.rpc('logistics_home')).error?.code).toBe('42501');
  expect((await sofia.rpc('logistics_home_urgent_loads', { p_limit: 5 })).error?.code).toBe(
    '42501',
  );
});
