import { expect, test } from '@playwright/test';
import {
  adminPanelCopy,
  brokeredCopy,
  clientLoadStateLabels,
  logisticsLoadsCopy,
} from '@transport/shared';

import { signInAs, signInAsStaff, type Client } from '../support/actors';
import { signInOnWeb, confirmDialog } from '../support/web';

// Cargas (L4): the client turns a quote down and Logística quotes it again,
// Logística cancels a load with a reason, and the tab filters the loads. The
// client still reads only its price and the carrier only its rate.

const b = brokeredCopy;
const l = logisticsLoadsCopy;

async function requestBrokered(shipper: Client, description: string): Promise<string> {
  const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
  const { data, error } = await shipper.rpc('request_brokered_load', {
    p_load: {
      origin: {
        address: 'Av. Constitución 100',
        city: 'Monterrey',
        state: 'Nuevo León',
        lat: 25.6866,
        lng: -100.3161,
      },
      destination: {
        address: 'Av. Vallarta 200',
        city: 'Guadalajara',
        state: 'Jalisco',
        lat: 20.6597,
        lng: -103.3496,
      },
      pickupWindow: { start: at(72), end: at(78) },
      deliveryWindow: { start: at(96), end: at(102) },
      cargoType: 'palletized',
      description,
      weightKg: 9000,
      unitType: 'torton',
      specialRequirements: [],
      proposedPriceCents: 2_000_000,
    },
    p_target_price_cents: 2_000_000,
  });
  if (error || !data) throw new Error(error?.message ?? 'empty response');
  return data;
}

test('the client rejects the quote, Logística quotes it again and then cancels the load', async ({
  page,
  browser,
}) => {
  const description = `Rechazo de cotización (E2E ${Date.now()})`;
  const sofia = await signInAs('sofia');
  const logistics = await signInAsStaff('logistica');
  const loadId = await requestBrokered(sofia, description);
  {
    const { error } = await logistics.rpc('admin_quote_brokered_load', {
      p_load_id: loadId,
      p_client_price_cents: 2_100_000,
      p_carrier_price_cents: 1_800_000,
    });
    expect(error).toBeNull();
  }

  await test.step('Sofía rejects the price, with her reason', async () => {
    await signInOnWeb(page, 'sofia');
    await page.goto(`/cliente/cargas/${loadId}`);
    await expect(page.getByRole('button', { name: b.shipper.approve('$21,000') })).toBeVisible();
    await page.getByTestId('reject-quote').click();
    await page.getByLabel(b.shipper.rejectReason).fill('Es más de lo que pago por esta ruta');
    await confirmDialog(page, b.shipper.rejectConfirm);
    await expect(page.getByText(clientLoadStateLabels.rejected).first()).toBeVisible();
    await expect(page.getByText(b.shipper.stageHelp.rejected)).toBeVisible();
    await expect(page.getByRole('button', { name: /^Aceptar/u })).toHaveCount(0);
    await expect(page.getByTestId('reject-quote')).toHaveCount(0);
  });

  await test.step('Logística is told, with the reason', async () => {
    const { data } = await logistics
      .from('notifications')
      .select('type, data')
      .eq('data->>loadId', loadId)
      .eq('type', 'brokered_quote_rejected');
    expect(data).toHaveLength(1);
    expect(data?.[0]?.data).toMatchObject({
      reason: 'Es más de lo que pago por esta ruta',
      amountCents: 2_100_000,
    });
  });

  const desk = await browser.newPage();
  await test.step('the load goes back to "Por cotizar" with the reason on its screen', async () => {
    await signInOnWeb(desk, 'logistica');
    await desk.goto('/logistica/cargas?etapa=toQuote');
    const row = desk
      .getByRole('row')
      .filter({ has: desk.locator(`a[href="/logistica/cargas/${loadId}"]`) });
    await expect(row).toContainText(b.admin.rejectedQuote);
    await desk.locator(`a[href="/logistica/cargas/${loadId}"]`).click();
    const notice = desk.getByTestId('quote-rejected');
    await expect(notice).toContainText(l.rejected.title);
    await expect(notice).toContainText('Es más de lo que pago por esta ruta');
  });

  await test.step('it quotes again and Sofía sees the new price only', async () => {
    const quote = desk.getByTestId('brokered-quote');
    await quote.getByLabel(b.admin.clientPrice).fill('19500');
    await quote.getByLabel(b.admin.carrierPrice).fill('17000');
    await quote.getByRole('button', { name: b.admin.quote }).click();
    await confirmDialog(desk, adminPanelCopy.confirm.quote.confirm);
    await expect(desk.getByText(b.admin.saved)).toBeVisible();
    await expect(desk.getByTestId('quote-rejected')).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole('button', { name: b.shipper.approve('$19,500') })).toBeVisible();
    await expect(page.getByText('$17,000')).toHaveCount(0);
    await expect(page.getByText('$21,000')).toHaveCount(0);
  });

  await test.step('the reason is mandatory to cancel, and the client reads it', async () => {
    await desk.reload();
    await desk.getByTestId('logistics-cancel-load').click();
    await confirmDialog(desk, l.cancel.confirm);
    // The dialog stays open: the form asks for the reason.
    await expect(
      desk.getByRole('alertdialog').getByText(l.cancel.errors.reasonRequired),
    ).toBeVisible();
    await desk.getByLabel(l.cancel.reason).fill('El cliente cambió de proveedor');
    await confirmDialog(desk, l.cancel.confirm);
    await expect(desk.getByTestId('cancellation-reason')).toContainText(
      'El cliente cambió de proveedor',
    );
    await expect(desk.getByTestId('logistics-cancel-load')).toHaveCount(0);

    await page.reload();
    await expect(page.getByText(clientLoadStateLabels.cancelled).first()).toBeVisible();
    await expect(page.getByText('El cliente cambió de proveedor')).toBeVisible();
    await desk.close();
  });

  await test.step('nobody else reads what only Logística reads', async () => {
    const jose = await signInAs('jose');
    for (const client of [sofia, jose]) {
      expect((await client.rpc('logistics_loads')).error?.code).toBe('42501');
      expect((await client.rpc('logistics_load_offers', { p_load_id: loadId })).error?.code).toBe(
        '42501',
      );
      expect(
        (await client.rpc('logistics_cancel_load', { p_load_id: loadId, p_reason: 'x' })).error
          ?.code,
      ).toBe('42501');
    }
    const prices = await sofia.from('load_client_prices').select('client_price_cents');
    expect(prices.data?.every((row) => row.client_price_cents !== 1_700_000)).toBe(true);
    expect((await jose.from('load_client_prices').select('id')).data).toEqual([]);
  });
});

test('Cargas filters the loads of the clients', async ({ page }) => {
  await signInOnWeb(page, 'logistica');
  await page.goto('/logistica/cargas');
  await expect(page.getByRole('heading', { name: l.title, level: 1 })).toBeVisible();
  // The seed's brokered load (I6), with both prices and nobody in charge yet.
  const row = page.getByRole('row').filter({ hasText: 'Apodaca → Zapopan' });
  await expect(row).toContainText('$12,000');
  await expect(row).toContainText('$10,800');

  await test.step('by client, origin and destination', async () => {
    await page.goto('/logistica/cargas?origen=apodaca&destino=jalisco');
    await expect(page.getByRole('row').filter({ hasText: 'Apodaca → Zapopan' })).toBeVisible();
    await page.goto('/logistica/cargas?cliente=zzz-no-existe');
    await expect(page.getByText(l.emptyFiltered)).toBeVisible();
    await page.goto('/logistica/cargas?destino=Zapopan&origen=Tijuana');
    await expect(page.getByText(l.emptyFiltered)).toBeVisible();
  });

  await test.step('by the form, which keeps the stage and can be cleared', async () => {
    await page.goto('/logistica/cargas?etapa=published');
    await page.getByLabel(l.filters.origin).fill('Apodaca');
    await page.getByRole('button', { name: l.filters.apply }).click();
    await expect(page).toHaveURL(/etapa=published/u);
    await expect(page).toHaveURL(/origen=Apodaca/u);
    await page
      .getByRole('form', { name: l.filters.label })
      .getByRole('link', { name: l.filters.clear })
      .click();
    await expect(page).toHaveURL(/\/logistica\/cargas\?etapa=published$/u);
  });

  await test.step('by pickup date and by person in charge', async () => {
    await page.goto('/logistica/cargas?desde=2000-01-01&hasta=2000-01-02');
    await expect(page.getByText(l.emptyFiltered)).toBeVisible();
    await page.goto('/logistica/cargas?desde=2000-01-01&hasta=2099-12-31');
    await expect(page.getByRole('row').filter({ hasText: 'Apodaca → Zapopan' })).toBeVisible();
    await page.goto('/logistica/cargas?responsable=sin');
    await expect(page.getByRole('row').filter({ hasText: 'Apodaca → Zapopan' })).toBeVisible();
    // A malformed filter is ignored, not an error.
    await page.goto('/logistica/cargas?responsable=no-es-uuid&desde=2026-02-30');
    await expect(page.getByRole('row').filter({ hasText: 'Apodaca → Zapopan' })).toBeVisible();
  });
});
