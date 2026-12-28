import { expect, test } from '@playwright/test';
import {
  adminPanelCopy,
  LOGISTICS_PERMISSIONS,
  logisticsCopy,
  logisticsFinanceCopy,
  logisticsPaymentsCopy,
  freightCopy,
} from '@transport/shared';

import { signInAsStaff } from '../support/actors';
import { createEmployee, lettersFor, setPermissions } from '../support/employees';
import { confirmDialog, passSecondFactorOnWeb, signInOnWeb } from '../support/web';

// Finanzas for the employees (M1b, M-D1). The principal turns on Finanzas for
// José and lets him record; José sees only that tab, records a collection and
// finds who recorded it; what he was not given is not drawn and the server
// refuses it. Without Finanzas, the address, the Excel and the CSVs do not open. The rule
// of each payment is in 138_logistics_finance_access.test.sql.

const c = logisticsFinanceCopy.movements;
const team = logisticsCopy.team;
const form = freightCopy.admin;
const run = Date.now();
const MOVEMENTS = '/logistica/finanzas?vista=cobros';

test('the principal opens Finanzas to an employee, who records a collection and nothing else', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const fullName = lettersFor(run, 'Jose Cobros');
  const employee = await createEmployee({
    fullName,
    email: `jose.e2e.${run}@demo.test`,
    phone: '+528155550196',
    permissions: ['trips.view', 'notifications.view'],
  });

  await test.step('the principal turns his tabs on and off in Equipo', async () => {
    await signInOnWeb(page, 'logistica');
    await page.goto('/logistica/equipo');
    await page.getByRole('link', { name: fullName }).first().click();
    const tab = (name: keyof typeof logisticsCopy.tabs) =>
      page.getByLabel(team.member.tabSwitch(logisticsCopy.tabs[name]), { exact: true });
    const key = (name: keyof typeof logisticsCopy.permissions) =>
      page.getByLabel(logisticsCopy.permissions[name].label, { exact: true });
    await expect(tab('trips')).toBeChecked();
    await expect(tab('finance')).not.toBeChecked();
    await tab('trips').uncheck();
    await tab('notifications').uncheck();
    await tab('finance').check();
    // Turning the tab on gives only the view.
    await expect(key('finance.view')).toBeChecked();
    for (const off of ['finance.record', 'finance.expenses', 'finance.authorize'] as const) {
      await expect(key(off)).not.toBeChecked();
    }
    await key('finance.authorize').check();
    await expect(page.getByText(logisticsCopy.authorizeWarning)).toBeVisible();
    await key('finance.authorize').uncheck();
    await expect(page.getByText(logisticsCopy.authorizeWarning)).toHaveCount(0);
    await key('finance.record').check();
    await page.getByRole('button', { name: team.member.permissionsSubmit }).click();
    await expect(page.getByText(team.member.permissionsSaved)).toBeVisible();
    await page.reload();
    await expect(tab('finance')).toBeChecked();
    await expect(key('finance.record')).toBeChecked();
    await expect(tab('trips')).not.toBeChecked();
  });

  const context = await browser.newContext({ locale: 'es-MX', timezoneId: 'America/Mexico_City' });
  const desk = await context.newPage();

  await test.step('he lands on Finanzas and sees no other tab', async () => {
    await signInOnWeb(desk, { email: employee.email, password: employee.password });
    await passSecondFactorOnWeb(desk, employee.totpKey);
    await desk.goto('/logistica');
    await expect(desk).toHaveURL(/\/logistica\/finanzas$/u);
    for (const path of ['/logistica/viajes', '/logistica/equipo', '/logistica/cargas']) {
      await desk.goto(path);
      await expect(desk).toHaveURL(/\/logistica\/finanzas$/u);
    }
  });

  const reference = `E2E${run}`;
  await test.step('he records a collection and it says who did it', async () => {
    await desk.goto(MOVEMENTS);
    const row = desk.getByTestId(/^movement-client_to_fulmis-/u).first();
    await row.getByText(c.openForm.client_to_fulmis, { exact: true }).click();
    await row.getByLabel(form.paymentAmount).fill('mil');
    await row.getByLabel(form.speiReference).fill(reference);
    // Without an amount there is nothing to confirm: the server says it.
    await row.getByRole('button', { name: form.save }).click();
    await expect(row.getByText(form.errors.amount)).toBeVisible();
    // What he typed is still there after the error.
    await expect(row.getByLabel(form.speiReference)).toHaveValue(reference);
    await row.getByLabel(form.paymentAmount).fill('1.50');
    await row.getByRole('button', { name: form.save }).click();
    await confirmDialog(desk, adminPanelCopy.confirm.recordPayment.confirm);
    await expect(desk.getByText(c.saved)).toBeVisible();
    const recorded = desk.getByTestId(`recorded-${reference}`);
    await expect(recorded).toContainText('$1.50');
    await expect(recorded).toContainText(fullName);
  });

  await test.step('the admin finds the same payment in the ledger', async () => {
    const admin = await signInAsStaff('admin');
    const { data } = await admin
      .from('freight_payments')
      .select('amount_cents, recorded_by')
      .eq('spei_reference', reference);
    expect(data).toEqual([{ amount_cents: 150, recorded_by: employee.userId }]);
  });

  await test.step('what he was not given is not drawn, and the server refuses it', async () => {
    await desk.goto('/logistica/finanzas?vista=gastos');
    await expect(
      desk.getByRole('heading', { name: logisticsFinanceCopy.title, level: 1 }),
    ).toBeVisible();
    await expect(desk.getByText(logisticsFinanceCopy.expenses.addTitle)).toHaveCount(0);
    await desk.goto('/logistica/finanzas?vista=pagos');
    await expect(
      desk.getByRole('button', { name: logisticsPaymentsCopy.approve.label }),
    ).toHaveCount(0);
    for (const refused of [
      await employee.client.rpc('logistics_approve_quick_pay', {
        p_trip_id: '5eed0008-0000-4000-8000-000000000005',
      }),
      await employee.client.rpc('logistics_reject_quick_pay', {
        p_trip_id: '5eed0008-0000-4000-8000-000000000005',
        p_reason: 'No',
      }),
      await employee.client.rpc('logistics_delete_expense', {
        p_id: '5eed0008-0000-4000-8000-000000000005',
      }),
      await employee.client.rpc('admin_record_freight_payment', {
        p_trip_id: '5eed0008-0000-4000-8000-000000000005',
        p_direction: 'client_to_fulmis',
        p_amount_cents: 100,
        p_paid_on: '2026-12-22',
        p_spei_reference: `NO${run}`,
      }),
    ]) {
      expect(refused.error?.code).toBe('42501');
    }
    const file = await desk.request.get('/logistica/finanzas/exportar');
    expect(file.headers()['content-type']).toContain('spreadsheetml');
    const csv = await desk.request.get('/logistica/finanzas/exportar?tabla=saldos');
    expect(csv.headers()['content-type']).toContain('text/csv');
  });

  await test.step('with every other key and no Finanzas, neither the address nor a file opens', async () => {
    await setPermissions(
      employee,
      LOGISTICS_PERMISSIONS.filter((perm) => !perm.startsWith('finance.')),
    );
    await desk.goto(MOVEMENTS);
    await expect(desk).toHaveURL(/\/logistica$/u);
    const file = await desk.request.get('/logistica/finanzas/exportar');
    expect(file.headers()['content-type'] ?? '').not.toContain('spreadsheetml');
    for (const table of ['saldos', 'pendientes', 'viajes', 'gastos', 'utilidad', 'flujo']) {
      const csv = await desk.request.get(`/logistica/finanzas/exportar?tabla=${table}`);
      expect(csv.headers()['content-type'] ?? '', table).not.toContain('text/csv');
      expect(csv.headers()['content-disposition'], table).toBeUndefined();
    }
    for (const refused of [
      await employee.client.rpc('logistics_finance_recordable'),
      await employee.client.rpc('logistics_finance_payments'),
      await employee.client.rpc('logistics_finance_accrual', {
        p_from: '2026-12-01',
        p_to: '2026-12-01',
      }),
    ]) {
      expect(refused.error?.code).toBe('42501');
    }
  });

  await context.close();
});
