import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';
import {
  freightInvoicesCopy,
  freightInvoiceValidationLabels as validationLabels,
  LOGISTICS_PERMISSIONS,
  logisticsFinanceCopy,
  logisticsHomeCopy,
  logisticsPaymentsCopy,
  notificationsInboxCopy,
  quickPayCopy,
} from '@transport/shared';

import { syntheticCfdi } from '../../packages/shared/src/freight/cfdi-fixtures';
import { signInAs, signInAsStaff } from '../support/actors';
import { toDateInput } from '../support/data';
import { createEmployee, lettersFor } from '../support/employees';
import { confirmDialog, passSecondFactorOnWeb, signInOnWeb } from '../support/web';

// Pagos por autorizar (M1, L-D2). Two carrier trips of Transportes Regios with
// the CFDI validated ask for the quick pay; the principal (JP) finds them in
// Finanzas, approves one and rejects the other with a reason the carrier reads.
// An employee with every permission but the ones of Finanzas is told of none,
// cannot open the view and cannot call the payment functions (M1b: who has them
// is in logistics-finance-access.spec.ts). Fulmis' RFC is set for the run and put
// back at the end, because quick-pay.spec.ts starts without it.

const c = logisticsPaymentsCopy;
const q = quickPayCopy;
const run = Date.now();
const PAYMENTS = '/logistica/finanzas?vista=pagos';

// Seed trips of Transportes Regios (Jorge), delivered, with their carrier side open:
// $39,770 net ($38,775.75 after the 2.5 % fee) and $38,800 net ($37,830).
const approved = {
  trip: '5eed0008-0000-4000-8000-000000000005',
  net: '38800.00',
  fee: '$970',
  amount: '$37,830',
};
const rejected = {
  trip: '5eed0008-0000-4000-8000-000000000003',
  net: '39770.00',
  fee: '$994.25',
  amount: '$38,775.75',
};
const FULMIS_RFC = 'FUL201015AB1';

test('the principal approves one request and rejects another; an employee is kept out', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const admin = await signInAsStaff('admin');
  const setRfc = (value: string | null) =>
    admin.rpc('admin_set_platform_setting', { p_key: 'fulmis.rfc', p_value: value });

  const decided = { approved: false };
  try {
    expect((await setRfc(FULMIS_RFC)).error).toBeNull();

    const jorge = await browser.newPage();
    await signInOnWeb(jorge, 'jorge');
    await test.step('Jorge uploads his CFDI of both trips: validated, since Fulmis has its RFC', async () => {
      await jorge.goto('/transportista/cobranza');
      for (const trip of [approved, rejected]) {
        const row = jorge.getByTestId(`collections-row-${trip.trip}`);
        await row.getByText(freightInvoicesCopy.carrier.upload, { exact: true }).click();
        const form = row.getByTestId('invoice-upload-carrier_to_fulmis');
        await form.getByLabel(freightInvoicesCopy.carrier.xml, { exact: true }).setInputFiles({
          name: 'cfdi.xml',
          mimeType: 'application/xml',
          buffer: Buffer.from(
            syntheticCfdi({
              issuerRfc: 'TRN120210LP4',
              receiverRfc: FULMIS_RFC,
              total: trip.net,
              uuid: randomUUID(),
            }),
          ),
        });
        await form
          .getByRole('button', { name: freightInvoicesCopy.carrier.submit, exact: true })
          .click();
        await expect(row.getByTestId('invoice-carrier_to_fulmis')).toContainText(
          validationLabels.validated,
        );
      }
    });

    await test.step('he asks for the quick pay on both, as the app does', async () => {
      const gerente = await signInAs('jorge');
      const fee = await gerente.rpc('carrier_quick_pay_fee_bps');
      expect(fee.error).toBeNull();
      for (const trip of [approved, rejected]) {
        const asked = await gerente.rpc('request_quick_pay', {
          p_trip_id: trip.trip,
          p_fee_bps: fee.data as number,
        });
        expect(asked.error).toBeNull();
      }
    });

    await signInOnWeb(page, 'logistica');

    await test.step('Inicio counts the requests and the tile leads to the view', async () => {
      await page.goto('/logistica');
      const tile = page.getByRole('link', {
        name: new RegExp(logisticsHomeCopy.tiles.pendingPayments.label, 'u'),
      });
      await expect(tile).toContainText('2');
      await tile.click();
      await expect(page).toHaveURL(/vista=pagos/u);
      await expect(
        page.getByRole('heading', { name: logisticsFinanceCopy.title, level: 1 }),
      ).toBeVisible();
    });

    await test.step('he was told in the app, and the notice opens the view', async () => {
      await page.goto('/logistica/notificaciones');
      await expect(page.getByText('Pago rápido solicitado').first()).toBeVisible();
      await page.getByRole('button', { name: notificationsInboxCopy.open }).first().click();
      await expect(page).toHaveURL(/\/logistica\/finanzas\?vista=pagos$/u);
    });

    await test.step('both requests wait with the carrier, the amount, the fee and the dates', async () => {
      await expect(page.getByRole('heading', { name: c.requests.title })).toBeVisible();
      for (const trip of [approved, rejected]) {
        const card = page.getByTestId(`payment-request-${trip.trip}`);
        await expect(card).toContainText('Transportes Regios');
        await expect(card.getByTestId('payment-amount')).toHaveText(trip.amount);
        await expect(card.getByTestId('payment-fee')).toHaveText(trip.fee);
        await expect(card.getByTestId('payment-blocker')).toHaveCount(0);
        await expect(card.getByRole('button', { name: c.approve.label })).toBeVisible();
      }
      await expect(page.getByTestId('payment-requests').getByRole('listitem')).toHaveCount(2);
    });

    await test.step('he approves one: it leaves the requests and waits to be sent', async () => {
      const card = page.getByTestId(`payment-request-${approved.trip}`);
      await card.getByRole('button', { name: c.approve.label }).click();
      await confirmDialog(page, c.approve.confirm);
      await expect(card).toHaveCount(0);
      decided.approved = true;
      await expect(page.getByTestId(`payment-scheduled-${approved.trip}`)).toContainText(
        approved.amount,
      );
    });

    await test.step('he rejects the other without a reason, then with it', async () => {
      const card = page.getByTestId(`payment-request-${rejected.trip}`);
      await card.getByText(c.reject.label, { exact: true }).click();
      await card.getByRole('button', { name: c.reject.submit }).click();
      await expect(card.getByText(c.errors.reason)).toBeVisible();
      await card.getByLabel(c.reject.reason).fill('Falta el comprobante de entrega');
      await card.getByRole('button', { name: c.reject.submit }).click();
      await confirmDialog(page, c.reject.confirm);
      await expect(card).toHaveCount(0);
    });

    await test.step('Jorge reads the decision of each one', async () => {
      await jorge.goto('/transportista/cobranza');
      await expect(
        jorge.getByTestId(`collections-row-${approved.trip}`).getByTestId('quick-pay-status'),
      ).toHaveText(q.carrier.approved(approved.amount));
      await expect(
        jorge.getByTestId(`collections-row-${rejected.trip}`).getByTestId('quick-pay-status'),
      ).toHaveText(q.carrier.rejected('Falta el comprobante de entrega'));
    });

    await test.step('an employee with every other permission is told of none and cannot decide', async () => {
      const employee = await createEmployee({
        fullName: lettersFor(run, 'Pablo Pagos'),
        email: `pablo.e2e.${run}@demo.test`,
        phone: '+528155550195',
        permissions: LOGISTICS_PERMISSIONS.filter((perm) => !perm.startsWith('finance.')),
      });
      const notices = await employee.client
        .from('notifications')
        .select('type')
        .eq('type', 'quick_pay_requested');
      expect(notices.error).toBeNull();
      expect(notices.data).toEqual([]);
      for (const refused of [
        await employee.client.rpc('logistics_payment_inbox'),
        await employee.client.rpc('logistics_quick_pay_exposure'),
        await employee.client.rpc('logistics_approve_quick_pay', { p_trip_id: approved.trip }),
        await employee.client.rpc('logistics_reject_quick_pay', {
          p_trip_id: rejected.trip,
          p_reason: 'No',
        }),
      ]) {
        expect(refused.error?.code).toBe('42501');
      }

      const context = await browser.newContext({
        locale: 'es-MX',
        timezoneId: 'America/Mexico_City',
      });
      const desk = await context.newPage();
      await signInOnWeb(desk, { email: employee.email, password: employee.password });
      await passSecondFactorOnWeb(desk, employee.totpKey);
      await desk.goto(PAYMENTS);
      await expect(desk).toHaveURL(/\/logistica$/u);
      await expect(desk.getByText(logisticsHomeCopy.tiles.pendingPayments.label)).toHaveCount(0);
      await context.close();
    });
    await jorge.close();
  } finally {
    // quick-pay.spec.ts starts without Fulmis' RFC and reads the exposure of the
    // quick pay it approves: the client of the trip approved here pays, which
    // takes it out of the exposure.
    expect((await setRfc(null)).error).toBeNull();
    if (decided.approved) {
      const paid = await admin.rpc('admin_record_freight_payment', {
        p_trip_id: approved.trip,
        p_direction: 'client_to_fulmis',
        p_amount_cents: 4_000_000,
        p_paid_on: toDateInput(new Date()),
        p_spei_reference: `MBAN0100E2E${run}`.slice(0, 30),
      });
      expect(paid.error).toBeNull();
    }
  }
});
