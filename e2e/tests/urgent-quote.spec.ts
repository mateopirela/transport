import { expect, test } from '@playwright/test';
import {
  brokeredCopy,
  loadsCopy,
  logisticsHomeCopy,
  logisticsLoadsCopy,
  notificationContent,
} from '@transport/shared';

import { signInAs, signInAsStaff } from '../support/actors';
import { hoursFromNow, toDateTimeLocal } from '../support/data';
import { fillLoadUnit, signInOnWeb } from '../support/web';

// Q5: the client asks for an urgent quote. Sofía sends one load as urgent from
// the form and asks for it on another one she had already sent; Logística is
// told once, sees them first and, once quoted, no longer has them pending. Who
// may ask, every state and the order against other loads are in
// 161_urgent_quote.test.sql. Both loads end cancelled: nothing stays urgent for
// the specs that follow.

const lf = loadsCopy.form;
const b = brokeredCopy;
const u = brokeredCopy.shipper.urgent;
/** The words before the date of "Pediste cotización urgente el …". */
const asked = u.asked('').replace(/\..*$/u, '').trim();

test('the client asks for an urgent quote and Logística sees it first', async ({
  page,
  browser,
}) => {
  const sofia = await signInAs('sofia');
  const logistics = await signInAsStaff('logistica');
  await signInOnWeb(page, 'sofia');

  /** Sends a load picked up in `days`, later than the others that wait. */
  const send = async (description: string, days: number, urgent: boolean): Promise<string> => {
    const at = (hours: number) => toDateTimeLocal(hoursFromNow(days * 24 + hours));
    await page.goto('/cliente/cargas/nueva');
    const streets = page.getByRole('textbox', { name: lf.street });
    await page.locator('#field-origin').selectOption({ label: 'Monterrey, Nuevo León' });
    await streets.nth(0).fill('Av. Constitución 400, Centro');
    await page.locator('#field-destination').selectOption({ label: 'Guadalajara, Jalisco' });
    await streets.nth(1).fill('Av. Vallarta 3000, Vallarta Poniente');
    await page.getByLabel(lf.pickupStart).fill(at(0));
    await page.getByLabel(lf.pickupEnd).fill(at(6));
    await page.getByLabel(lf.deliveryStart).fill(at(24));
    await page.getByLabel(lf.deliveryEnd).fill(at(30));
    await page.getByLabel(lf.cargoType).selectOption('palletized');
    await page.getByLabel(lf.description).fill(description);
    await page.getByLabel(lf.weightKg).fill('9000');
    await fillLoadUnit(page, {
      truck: 'torton',
      body: 'stake_bed',
      feet: 24,
      axles: 'any',
      declaredValue: '380000',
    });
    if (urgent) await page.getByLabel(u.option).check();
    await page.getByRole('button', { name: b.shipper.submit }).click();
    await expect(page).toHaveURL(/\/cliente\/cargas\/[0-9a-f-]{36}$/u);
    return page.url().split('/').at(-1) ?? '';
  };
  /** The notices of a new request Logística has of a load. */
  const notices = async (loadId: string) => {
    const { data } = await logistics
      .from('notifications')
      .select('type, data')
      .eq('data->>loadId', loadId);
    return data ?? [];
  };

  const card = page.getByTestId('brokered-load');
  let urgentId = '';
  await test.step('Sofía sends a load as urgent, and Logística is told once', async () => {
    urgentId = await send('Refacciones urgentes (Q5)', 10, true);
    await expect(card).toContainText(asked);
    await expect(page.getByTestId('request-urgent-quote')).toHaveCount(0);
    const told = await notices(urgentId);
    expect(told).toHaveLength(1);
    expect(told[0]?.data).toMatchObject({ urgent: true });
    expect(notificationContent('brokered_load_requested', told[0]?.data).title).toBe(
      'Cotización urgente',
    );
  });

  let laterId = '';
  await test.step('and asks for it on another load after sending it', async () => {
    laterId = await send('Empaques en tarimas (Q5)', 11, false);
    await expect(card).not.toContainText(asked);
    expect((await notices(laterId))[0]?.data).not.toHaveProperty('urgent');
    await page.getByTestId('request-urgent-quote').click();
    await expect(card).toContainText(asked);
    await expect(page.getByTestId('request-urgent-quote')).toHaveCount(0);
  });

  await test.step('nobody else can ask for it, nor write it', async () => {
    for (const user of ['ana', 'jose'] as const) {
      const other = await signInAs(user);
      const { error } = await other.rpc('request_urgent_quote', { p_load_id: laterId });
      expect(error?.code, user).toBe('42501');
    }
    const { error } = await sofia
      .from('load_client_prices')
      .update({ urgent_requested_at: null })
      .eq('load_id', laterId);
    expect(error?.code).toBe('42501');
  });

  const desk = await browser.newPage();
  const links = desk.locator('a[href^="/logistica/cargas/"]');
  await test.step('Logística has both first, in Inicio and in Cargas, with their mark', async () => {
    await signInOnWeb(desk, 'logistica');
    const h = logisticsHomeCopy.urgentQuotes;
    const panel = desk.getByRole('region', { name: h.title });
    await expect(panel).toContainText(h.count(2));
    await expect(panel.locator(`a[href="/logistica/cargas/${urgentId}"]`)).toBeVisible();

    await desk.goto('/logistica/cargas');
    await expect(links.nth(0)).toHaveAttribute('href', `/logistica/cargas/${urgentId}`);
    await expect(links.nth(1)).toHaveAttribute('href', `/logistica/cargas/${laterId}`);
    const marked = desk
      .getByRole('row')
      .filter({ has: desk.getByText(b.admin.urgentQuote, { exact: true }) });
    await expect(marked).toHaveCount(2);
    // The mark fits in its column and does not widen the table past its box.
    const fits = await marked
      .first()
      .getByText(b.admin.urgentQuote, { exact: true })
      .evaluate((node) => {
        const cell = node.closest('td')?.getBoundingClientRect();
        const box = node.closest('table')?.parentElement;
        return {
          cell: cell !== undefined && node.getBoundingClientRect().right <= cell.right,
          table: box != null && box.scrollWidth <= box.clientWidth,
        };
      });
    expect(fits).toEqual({ cell: true, table: true });

    await desk.getByLabel(logisticsLoadsCopy.filters.urgent).check();
    await desk.getByRole('button', { name: logisticsLoadsCopy.filters.apply }).click();
    await expect(desk).toHaveURL(/urgente=1/u);
    await expect(links).toHaveCount(2);

    await links.nth(0).click();
    await expect(desk.getByTestId('urgent-quote')).toContainText(b.admin.urgentQuoteTitle);
  });

  await test.step('once quoted, it is no longer an urgent one', async () => {
    const { error } = await logistics.rpc('admin_quote_brokered_load', {
      p_load_id: urgentId,
      p_client_price_cents: 2_000_000,
      p_carrier_price_cents: 1_800_000,
    });
    expect(error).toBeNull();
    await desk.reload();
    await expect(desk.getByText(b.admin.stage.waitingClient).first()).toBeVisible();
    await expect(desk.getByTestId('urgent-quote')).toHaveCount(0);
    await desk.goto('/logistica/cargas?urgente=1');
    await expect(links).toHaveCount(1);
    await expect(links.first()).toHaveAttribute('href', `/logistica/cargas/${laterId}`);
    await page.goto(`/cliente/cargas/${urgentId}`);
    await expect(page.getByRole('button', { name: b.shipper.approve('$20,000') })).toBeVisible();
    await expect(card).not.toContainText(asked);
  });

  await test.step('a cancelled load is not pending either', async () => {
    for (const loadId of [urgentId, laterId]) {
      const { error } = await sofia.rpc('cancel_load', { p_load_id: loadId });
      expect(error).toBeNull();
    }
    await desk.goto('/logistica/cargas?urgente=1');
    await expect(desk.getByText(logisticsLoadsCopy.emptyFiltered)).toBeVisible();
    await desk.close();
  });
});
