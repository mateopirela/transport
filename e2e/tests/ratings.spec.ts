import { expect, test, type Page } from '@playwright/test';
import { ratingsCopy } from '@transport/shared';

import { signInAs, signInAsStaff } from '../support/actors';
import { ids } from '../support/demo';
import { confirmDialog, signInOnWeb } from '../support/web';

// Ratings at the end of a trip and the publishing pause (N7), on a closed trip
// of Ana with Transportes Regios that Andrea coordinated and Pedro drove. Who
// may read each one is proved in 137_ratings; here, each screen.

const c = ratingsCopy;
const h = c.hold;
const run = Date.now();
const comments = {
  carrier: `Entregó a tiempo ${run}`,
  coordinator: `Buena coordinación ${run}`,
  operator: `Buen manejo ${run}`,
};

/** Sends the stars and the comment of one form; the page then shows them instead. */
async function rate(page: Page, subject: keyof typeof comments, stars: number): Promise<void> {
  const form = page.getByTestId(`rate-${subject}`);
  await form.getByRole('radio', { name: c.stars(stars), exact: true }).check({ force: true });
  await form.getByLabel(c.form.comment).fill(comments[subject]);
  await form.getByRole('button', { name: c.form.send }).click();
  const rated = page.getByTestId(`rated-${subject}`);
  await expect(rated).toContainText(comments[subject]);
  await expect(rated.getByRole('img', { name: c.stars(stars), exact: true })).toBeVisible();
  await expect(form).toHaveCount(0);
}

test('each role rates a finished trip and reads only what is theirs', async ({ page, browser }) => {
  const as = async (user: 'jorge' | 'andrea' | 'logistica') => {
    const context = await browser.newContext({
      locale: 'es-MX',
      timezoneId: 'America/Mexico_City',
    });
    const other = await context.newPage();
    await signInOnWeb(other, user);
    return other;
  };

  // Z1: with this minimum, less than five stars stop the carrier.
  const setPolicy = async (other: Page, average: string, ratings: string) => {
    await other.goto('/logistica/equipo');
    const form = other.getByTestId('hold-policy-form');
    await form.getByLabel(h.policy.average).fill(average);
    await form.getByLabel(h.policy.ratings).fill(ratings);
    await form.getByRole('button', { name: h.policy.submit }).click();
  };
  await test.step('the principal sets when a badly rated carrier stops by itself', async () => {
    const logistica = await as('logistica');
    await setPolicy(logistica, '6', '1');
    await expect(logistica.getByText(h.policy.errors.average)).toBeVisible();
    await setPolicy(logistica, '5', '1');
    await expect(logistica.getByText(h.policy.saved)).toBeVisible();
    await logistica.context().close();
  });

  await test.step('the client rates the carrier, once, and is asked for the stars', async () => {
    await signInOnWeb(page, 'ana');
    // Nothing to rate while the trip is under way.
    await page.goto(`/cliente/viajes/${ids.unloadingTrip}`);
    await expect(page.getByTestId('assigned-truck')).toBeVisible();
    await expect(page.getByTestId('rate-carrier')).toHaveCount(0);

    await page.goto(`/cliente/viajes/${ids.ratedTrip}`);
    const form = page.getByTestId('rate-carrier');
    await expect(form).toContainText(c.form.audience.carrier);
    await form.getByRole('button', { name: c.form.send }).click();
    await expect(form.getByText(c.errors.chooseStars)).toBeVisible();
    await rate(page, 'carrier', 4);
  });

  await test.step('Andrea rates Pedro and does not see what the client wrote', async () => {
    const andrea = await as('andrea');
    await andrea.goto(`/transportista/viajes/${ids.ratedTrip}`);
    await expect(andrea.getByTestId('rate-coordinator')).toHaveCount(0);
    await rate(andrea, 'operator', 5);
    await expect(andrea.getByText(comments.carrier)).toHaveCount(0);
    // Nor in "Evaluaciones": the rating of the company is for the Gerente (Q3).
    await andrea.goto('/transportista/evaluaciones');
    await expect(andrea.getByRole('heading', { name: c.staff.title, level: 1 })).toBeVisible();
    await expect(andrea.getByText(comments.operator)).toBeVisible();
    await expect(andrea.getByTestId('company-rating')).toHaveCount(0);
    await expect(andrea.getByText(comments.carrier)).toHaveCount(0);
    await andrea.context().close();
  });

  await test.step('Jorge rates Andrea and reads every internal rating and what the client said', async () => {
    const jorge = await as('jorge');
    await jorge.goto(`/transportista/viajes/${ids.ratedTrip}`);
    await expect(jorge.getByTestId('rate-operator')).toHaveCount(0);
    await rate(jorge, 'coordinator', 3);
    await jorge.goto('/transportista/evaluaciones');
    await expect(jorge.getByRole('heading', { name: c.staff.title, level: 1 })).toBeVisible();
    await expect(jorge.getByText(comments.coordinator)).toBeVisible();
    await expect(jorge.getByText(comments.operator)).toBeVisible();
    // The clients' rating of the company, without the client or the trip (Q3).
    const company = jorge.getByTestId('company-rating');
    await expect(company.getByRole('heading', { name: c.company.title })).toBeVisible();
    const row = company.getByRole('row').filter({ hasText: comments.carrier });
    await expect(row.getByRole('img', { name: c.stars(4), exact: true })).toBeVisible();
    await expect(company).not.toContainText('Aceros del Norte');
    await expect(company.getByRole('link')).toHaveCount(0);
    await jorge.context().close();
  });

  await test.step('Logística reads the comment of the client, and no internal rating', async () => {
    const logistica = await as('logistica');
    await logistica.goto(`/logistica/directorio/${ids.regiosCompany}`);
    const standing = logistica.getByTestId('carrier-standing');
    await expect(standing).toContainText(comments.carrier);
    await expect(logistica.getByText(comments.coordinator)).toHaveCount(0);
    await expect(logistica.getByText(comments.operator)).toHaveCount(0);

    // Those stars stopped it (Z1): it says why, and Logística resumes it.
    await expect(standing).toContainText(h.stoppedByRating('').trim());
    await expect(standing).toContainText(h.rule(5, 1));
    await logistica.goto('/logistica/notificaciones');
    await expect(logistica.getByText(h.notice.title).first()).toBeVisible();
    await logistica.goto(`/logistica/directorio/${ids.regiosCompany}`);
    await standing.getByRole('button', { name: h.resume }).click();
    await confirmDialog(logistica, h.resumeConfirm);
    await expect(standing.getByRole('button', { name: h.stop })).toBeVisible();
    await expect(standing).toContainText(h.stoppedByRating('').trim());
    await setPolicy(logistica, '3', '5');
    await expect(logistica.getByText(h.policy.saved)).toBeVisible();
    await logistica.context().close();
  });
});

test('Logística stops and resumes publishing to a carrier, with a reason', async ({ page }) => {
  const manager = await signInAs('jorge');
  const sees = async (table: 'loads' | 'trips', id: string) => {
    const { data, error } = await manager.from(table).select('id').eq('id', id);
    if (error) throw new Error(error.message);
    return data.length === 1;
  };
  expect(await sees('loads', ids.flatbedLoad)).toBe(true);

  await signInOnWeb(page, 'logistica');
  await page.goto(`/logistica/directorio/${ids.regiosCompany}`);
  const standing = page.getByTestId('carrier-standing');
  try {
    await test.step('it needs a reason', async () => {
      await standing.getByLabel(h.reason).fill('ab');
      await standing.getByRole('button', { name: h.stop }).click();
      await expect(standing.getByText(h.errors.reason)).toBeVisible();
    });

    await test.step('stopped: no new loads, the trips go on, and the carrier is marked', async () => {
      await standing.getByLabel(h.reason).fill(`Prueba ${run}`);
      await standing.getByRole('button', { name: h.stop }).click();
      await confirmDialog(page, h.stopConfirm);
      await expect(standing).toContainText(h.held);
      expect(await sees('loads', ids.flatbedLoad)).toBe(false);
      expect(await sees('trips', ids.unloadingTrip)).toBe(true);
      await page.goto('/logistica/directorio?tipo=carrier&q=Regios');
      await expect(page.getByText(h.mark)).toBeVisible();
    });

    await test.step('resumed: the loads come back and the history keeps the reason', async () => {
      await page.goto(`/logistica/directorio/${ids.regiosCompany}`);
      await standing.getByRole('button', { name: h.resume }).click();
      await confirmDialog(page, h.resumeConfirm);
      await expect(standing).toContainText(h.active);
      await expect(standing).toContainText(`Prueba ${run}`);
      expect(await sees('loads', ids.flatbedLoad)).toBe(true);
    });
  } finally {
    // The specs that follow need this carrier to receive loads.
    if (!(await sees('loads', ids.flatbedLoad))) {
      const staff = await signInAsStaff('logistica');
      await staff.rpc('logistics_release_carrier', { p_company_id: ids.regiosCompany });
    }
  }
});
