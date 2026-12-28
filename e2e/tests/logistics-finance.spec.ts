import { expect, test } from '@playwright/test';
import { logisticsFinanceCopy } from '@transport/shared';

import { confirmDialog, signInOnWeb, waitForHydration } from '../support/web';

// Finanzas de Logística (L11, L-D2). The principal opens the tab, records a
// cost, edits it and deletes it, sets the revenue target of the month and sees
// it against the real figure, reads the profit by trip and the reports, and
// downloads the Excel file. Y1: the balance of each client and carrier, and the
// tables as CSV for Google Sheets. No other role has a way in. The employee who never
// opens Finanzas is in logistics-team.spec.ts.

const c = logisticsFinanceCopy;
const run = Date.now();
const description = `Diésel de la unidad 12 (${run})`;
const FINANCE = '/logistica/finanzas';

test('the principal records a cost, sets a budget, reads the reports and downloads the Excel', async ({
  page,
}) => {
  await signInOnWeb(page, 'logistica');
  await page.goto(FINANCE);

  await test.step('the panel shows the period, the cash and what is owed', async () => {
    await expect(page.getByRole('heading', { name: c.title, level: 1 })).toBeVisible();
    await expect(page.getByText(c.panel.kpis.revenue).first()).toBeVisible();
    // The folded list of CSV files says UAFIR too.
    await expect(
      page.getByText(c.panel.kpis.uafir).filter({ visible: true }).first(),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: c.panel.cashTitle })).toBeVisible();
    await expect(page.getByRole('heading', { name: c.panel.openTitle })).toBeVisible();
    await expect(page.getByText(c.accrualNote)).toBeVisible();
  });

  await test.step('a cost is added and appears in the list', async () => {
    await page.getByRole('link', { name: c.views.expenses }).click();
    await expect(page).toHaveURL(/vista=gastos/u);
    const form = page.getByRole('region', { name: c.expenses.addTitle });
    const amount = form.getByLabel(c.expenses.fields.amount, { exact: true });
    await waitForHydration(amount);
    await amount.fill('1250.50');
    await form.getByLabel(c.expenses.fields.kind, { exact: true }).selectOption('fuel');
    await form.getByLabel(c.expenses.fields.description, { exact: true }).fill(description);
    await form.getByRole('button', { name: c.expenses.submit }).click();
    await expect(page.getByText(c.expenses.saved)).toBeVisible();
    await expect(page.getByRole('cell', { name: description })).toBeVisible();
  });

  await test.step('a wrong amount is said in its field', async () => {
    const form = page.getByRole('region', { name: c.expenses.addTitle });
    await form.getByLabel(c.expenses.fields.amount, { exact: true }).fill('mucho');
    await form.getByLabel(c.expenses.fields.description, { exact: true }).fill('Algo');
    await form.getByRole('button', { name: c.expenses.submit }).click();
    await expect(page.getByText(c.validation.amount)).toBeVisible();
  });

  await test.step('the cost is edited and the list shows the new amount', async () => {
    const row = page.getByRole('row').filter({ hasText: description });
    await row.getByRole('link', { name: c.expenses.edit }).click();
    await expect(page).toHaveURL(/gasto=/u);
    const editForm = page.getByRole('region', { name: c.expenses.editTitle });
    const amount = editForm.getByLabel(c.expenses.fields.amount, { exact: true });
    await expect(amount).toHaveValue('1250.50');
    await amount.fill('1300');
    await editForm.getByRole('button', { name: c.expenses.submitEdit }).click();
    await expect(page).not.toHaveURL(/gasto=/u);
    await expect(page.getByRole('row').filter({ hasText: description })).toContainText('$1,300');
  });

  await test.step('a fixed cost is added', async () => {
    const form = page.getByRole('region', { name: c.expenses.fixed.addTitle });
    const name = `Renta de la oficina (${run})`;
    await form.getByLabel(c.expenses.fixed.fields.name, { exact: true }).fill(name);
    await form.getByLabel(c.expenses.fixed.fields.amount, { exact: true }).fill('8000');
    await form.getByLabel(c.expenses.fixed.fields.kind, { exact: true }).selectOption('rent');
    await form.getByRole('button', { name: c.expenses.fixed.submit }).click();
    await expect(page.getByText(c.expenses.fixed.saved)).toBeVisible();
    await expect(page.getByRole('cell', { name })).toBeVisible();
  });

  await test.step('the budget of the month is set and read against the real figure', async () => {
    await page.getByRole('link', { name: c.views.budget }).click();
    await expect(page).toHaveURL(/vista=presupuesto/u);
    const fuel = page.getByLabel(c.kinds.fuel, { exact: true });
    await waitForHydration(fuel);
    await fuel.fill('1000');
    await page.getByLabel(c.budget.revenueTarget, { exact: true }).fill('50000');
    await page.getByRole('button', { name: c.budget.submit }).click();
    await expect(page.getByText(c.budget.saved)).toBeVisible();
    const row = page.getByRole('row').filter({ hasText: c.kinds.fuel });
    await expect(row).toContainText('$1,000');
    await expect(row).toContainText(c.budget.status.over);
    await expect(page.getByRole('row').filter({ hasText: c.budget.revenueTarget })).toContainText(
      '$50,000',
    );
  });

  await test.step('profitability and the reports read', async () => {
    await page.getByRole('link', { name: c.views.profitability }).click();
    await expect(page.getByRole('heading', { name: c.profitability.title })).toBeVisible();
    await page.getByRole('link', { name: c.views.reports }).click();
    for (const title of [
      c.reports.profit.client,
      c.reports.profit.carrier,
      c.reports.profit.route,
      c.reports.deliveries.title,
    ]) {
      await expect(page.getByRole('heading', { name: title })).toBeVisible();
    }
  });

  await test.step('the Excel file downloads as a real .xlsx', async () => {
    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: c.export.label }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^finanzas-\d{4}(?:-\d{2})?\.xlsx$/u);
    const path = await file.path();
    const { readFile } = await import('node:fs/promises');
    const bytes = await readFile(path);
    // A zip: "PK", and the workbook part inside.
    expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK');
    expect(bytes.includes(Buffer.from('xl/workbook.xml'))).toBe(true);
  });

  await test.step('the budget and the cost are removed', async () => {
    await page.getByRole('link', { name: c.views.budget }).click();
    await page.getByLabel(c.kinds.fuel, { exact: true }).fill('');
    await page.getByLabel(c.budget.revenueTarget, { exact: true }).fill('');
    await page.getByRole('button', { name: c.budget.submit }).click();
    await expect(page.getByText(c.budget.saved)).toBeVisible();

    await page.getByRole('link', { name: c.views.expenses }).click();
    const row = page.getByRole('row').filter({ hasText: description });
    await row.getByRole('button', { name: c.expenses.delete }).click();
    await confirmDialog(page, c.expenses.deleteConfirm);
    await expect(page.getByRole('cell', { name: description })).toHaveCount(0);
  });
});

test('the principal sees each balance and downloads the tables for Google Sheets', async ({
  page,
}) => {
  const csv = c.export.csv;
  const b = c.panel.balances;
  await signInOnWeb(page, 'logistica');
  await page.goto(FINANCE);

  const clients = page.getByTestId('balance-receivable');
  const carriers = page.getByTestId('balance-payable');
  // Apart from the tab "Viajes" and the view "Gastos", which have the same names.
  const files = page.locator('details').filter({ hasText: csv.title });
  const fileLink = (label: string) => files.getByRole('link', { name: label, exact: true });
  await test.step('the panel says what each client owes and what each carrier is owed', async () => {
    await expect(page.getByRole('heading', { name: b.receivable })).toBeVisible();
    await expect(page.getByRole('heading', { name: b.payable })).toBeVisible();
    await expect(clients.first()).toContainText('$');
    await expect(carriers.first()).toContainText('$');
  });

  await test.step('the balances file has one line per company of the screen', async () => {
    await page.getByText(csv.title, { exact: true }).click();
    const download = page.waitForEvent('download');
    await fileLink(csv.files.balances.label).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^finanzas-saldos-\d{4}-\d{2}-\d{2}\.csv$/u);
    const { readFile } = await import('node:fs/promises');
    const text = await readFile(await file.path(), 'utf8');
    expect(text.startsWith('\uFEFFTipo,Empresa,Viajes,Vencido,Retenido,Saldo\r\n')).toBe(true);
    const lines = text.trimEnd().split('\r\n').slice(1);
    expect(lines).toHaveLength((await clients.count()) + (await carriers.count()));
    // Plain numbers: no "$" and no thousands separator.
    for (const line of lines) expect(line).toMatch(/,\d+\.\d{2}$/u);
  });

  await test.step('every file is private, and takes the filters of the screen', async () => {
    for (const { label } of Object.values(csv.files)) {
      const href = await fileLink(label).getAttribute('href');
      const response = await page.request.get(href ?? '');
      expect(response.status(), label).toBe(200);
      expect(response.headers()['content-type'], label).toBe('text/csv; charset=utf-8');
      expect(response.headers()['cache-control'], label).toBe('private, no-store');
    }
    const lines = async (query: string) =>
      (await (await page.request.get(`${FINANCE}/exportar?${query}`)).text())
        .trimEnd()
        .split('\r\n')
        .slice(1);
    const year = new Date().getFullYear();
    // Last year is there whole, whatever month the suite runs in.
    const all = [
      ...(await lines(`tabla=viajes&anio=${year}&mes=todo`)),
      ...(await lines(`tabla=viajes&anio=${year - 1}&mes=todo`)),
    ];
    expect(all.length).toBeGreaterThan(0);
    expect(await lines(`tabla=viajes&anio=${year}&mes=todo&cliente=Nadie`)).toEqual([]);
    expect(await lines(`tabla=viajes&anio=2020&mes=1`)).toEqual([]);
    expect(await lines(`tabla=gastos&anio=2020&mes=1&tipo=fuel`)).toEqual([]);
  });

  await test.step('a table that does not exist is not found', async () => {
    const response = await page.request.get(`${FINANCE}/exportar?tabla=clientes`);
    expect(response.status()).toBe(404);
  });

  await test.step('it fits a phone', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(fileLink(csv.files.open.label)).toBeVisible();
    await expect(carriers.first()).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
  });
});

for (const user of ['sofia', 'jorge', 'andrea', 'pedro', 'admin'] as const) {
  test(`${user} does not get into Finanzas nor its files`, async ({ page }) => {
    await signInOnWeb(page, user);
    await page.goto(FINANCE);
    await expect(page).not.toHaveURL(/\/logistica/u);
    for (const query of ['', '?tabla=saldos', '?tabla=viajes']) {
      const response = await page.request.get(`${FINANCE}/exportar${query}`, { maxRedirects: 0 });
      expect(response.status(), query).not.toBe(200);
      expect(response.headers()['content-disposition'], query).toBeUndefined();
    }
  });
}

test('without a session no file of Finanzas downloads', async ({ page }) => {
  const response = await page.request.get(`${FINANCE}/exportar?tabla=saldos`, { maxRedirects: 0 });
  expect(response.status()).not.toBe(200);
});
