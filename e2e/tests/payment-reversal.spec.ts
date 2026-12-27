import { expect, test } from '@playwright/test';
import {
  adminPanelCopy,
  freightCopy,
  LOGISTICS_PERMISSIONS,
  logisticsFinanceCopy,
} from '@transport/shared';

import { signInAsStaff } from '../support/actors';
import { ids } from '../support/demo';
import { createEmployee, lettersFor } from '../support/employees';
import { confirmDialog, passSecondFactorOnWeb, signInOnWeb } from '../support/web';

// O1: a collection recorded with the wrong amount. The principal takes it out
// with a reason, records the right one with the same SPEI key, and both stay in
// the list. An employee with every key sees the correction but cannot do one.
// The rule of each case is in 143_reverse_freight_payment.test.sql.

const c = logisticsFinanceCopy.movements;
const form = freightCopy.admin;
const r = freightCopy.reversal;
const run = Date.now();
const reference = `E2EO1${run}`;
const MOVEMENTS = '/logistica/finanzas?vista=cobros';

test('the principal takes out a wrong collection and records the right one', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  await signInOnWeb(page, 'logistica');
  await page.goto(MOVEMENTS);

  // Any but the held trip of quick-pay.spec.ts: what stays collected here would
  // change the exposure that spec reads when both run on the same database.
  const testId = await page
    .locator(`[data-testid^="movement-client_to_fulmis-"]:not([data-testid$="${ids.heldTrip}"])`)
    .first()
    .getAttribute('data-testid');
  const record = async (amount: string) => {
    const row = page.getByTestId(testId ?? '');
    await row.getByText(c.openForm.client_to_fulmis, { exact: true }).click();
    await row.getByLabel(form.paymentAmount).fill(amount);
    await row.getByLabel(form.speiReference).fill(reference);
    await row.getByRole('button', { name: form.save }).click();
    await confirmDialog(page, adminPanelCopy.confirm.recordPayment.confirm);
    await expect(page.getByText(c.saved)).toBeVisible();
  };
  const rows = page.getByTestId(`recorded-${reference}`);

  await test.step('records it wrong and takes it out, with a reason', async () => {
    await record('2.50');
    await expect(rows).toHaveCount(1);
    await rows.getByText(r.open, { exact: true }).click();
    // Without a reason nothing is confirmed: the form asks for it.
    await rows.getByRole('button', { name: r.submit, exact: true }).click();
    await expect(rows.getByText(r.errors.reason)).toBeVisible();
    await rows.getByLabel(r.reason, { exact: true }).fill('El monto era 1.50');
    await rows.getByRole('button', { name: r.submit, exact: true }).click();
    await confirmDialog(page, r.confirm);
    await expect(page.getByText(r.done)).toBeVisible();
    await expect(rows.getByTestId('payment-reversal')).toContainText('El monto era 1.50');
    await expect(rows.getByText(r.open, { exact: true })).toHaveCount(0);
  });

  await test.step('records the right one with the same key', async () => {
    await page.goto(MOVEMENTS);
    await record('1.50');
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: r.pill })).toHaveCount(1);
    await expect(rows.filter({ hasText: r.pill })).toContainText('$2.50');
    await expect(rows.filter({ hasNotText: r.pill })).toContainText('$1.50');
  });

  await test.step('the admin finds both in the ledger', async () => {
    const admin = await signInAsStaff('admin');
    const { data } = await admin
      .from('freight_payments')
      .select('amount_cents, freight_payment_reversals(reason)')
      .eq('spei_reference', reference)
      .order('amount_cents');
    expect(data).toHaveLength(2);
    expect(JSON.stringify(data?.[0])).not.toContain('El monto');
    expect(JSON.stringify(data?.[1])).toContain('El monto era 1.50');
  });

  await test.step('an employee with every key reads it and cannot do it', async () => {
    const employee = await createEmployee({
      fullName: lettersFor(run, 'Ana Cobros'),
      email: `ana.o1.${run}@demo.test`,
      phone: '+528155550197',
      permissions: [...LOGISTICS_PERMISSIONS],
    });
    const context = await browser.newContext({
      locale: 'es-MX',
      timezoneId: 'America/Mexico_City',
    });
    const desk = await context.newPage();
    await signInOnWeb(desk, { email: employee.email, password: employee.password });
    await passSecondFactorOnWeb(desk, employee.totpKey);
    await desk.goto(MOVEMENTS);
    const seen = desk.getByTestId(`recorded-${reference}`);
    await expect(seen).toHaveCount(2);
    await expect(seen.filter({ hasText: r.pill })).toContainText('El monto era 1.50');
    await expect(desk.getByText(r.open, { exact: true })).toHaveCount(0);
    const { data } = await employee.client.rpc('logistics_finance_payments', { p_limit: 100 });
    const counts = data?.find((p) => p.spei_reference === reference && !p.reversed_at);
    const { error } = await employee.client.rpc('reverse_freight_payment', {
      p_payment_id: counts?.payment_id ?? '',
      p_reason: 'No me toca',
    });
    expect(counts).toBeDefined();
    expect(error?.code).toBe('42501');
    await context.close();
  });
});
