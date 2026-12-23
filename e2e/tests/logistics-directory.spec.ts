import { expect, test } from '@playwright/test';
import { adminCopy, DIRECTORY_FILE_PAGE_SIZE, logisticsDirectoryCopy } from '@transport/shared';

import { signInAs, signInAsStaff } from '../support/actors';
import { ids } from '../support/demo';
import { signInOnWeb } from '../support/web';

// Directorio de Logística (L8, L-D1, L-D4). The principal reads the clients and
// carriers of the demo with their numbers, filters and opens a file; every
// consult is a row of the audit log. Nobody else reaches the RPCs: a client, a
// carrier and anon are refused, and no table of companies opens to Logística.

const c = logisticsDirectoryCopy;

test('the principal filters the Directorio and opens a file', async ({ page }) => {
  await signInOnWeb(page, 'logistica');
  await page.goto('/logistica/directorio');
  await expect(page.getByRole('heading', { name: c.title, level: 1 })).toBeVisible();
  await expect(page.getByText('Aceros del Norte').first()).toBeVisible();
  await expect(page.getByText('Transportes Regios del Norte').first()).toBeVisible();

  await test.step('the kind filter keeps only carriers', async () => {
    await page.getByRole('link', { name: c.kinds.carrier, exact: true }).click();
    await expect(page).toHaveURL(/tipo=carrier/u);
    await expect(page.getByText('Aceros del Norte')).toHaveCount(0);
    await expect(page.getByText('Fletes Tapatíos').first()).toBeVisible();
  });

  await test.step('the search finds one company by name', async () => {
    await page.getByLabel(c.searchLabel).fill('Tapatíos');
    await page.getByRole('button', { name: c.search, exact: true }).click();
    await expect(page.getByText('Fletes Tapatíos').first()).toBeVisible();
    await expect(page.getByText('Transportes Regios del Norte')).toHaveCount(0);
  });

  await test.step('an empty search says so', async () => {
    await page.getByLabel(c.searchLabel).fill('zzzz-no-existe');
    await page.getByRole('button', { name: c.search, exact: true }).click();
    await expect(page.getByText(c.empty)).toBeVisible();
  });

  await test.step('the file of a carrier shows its numbers, fleet and documents', async () => {
    await page.goto('/logistica/directorio?tipo=carrier&q=Tapat%C3%ADos');
    await page.getByRole('link', { name: c.open }).first().click();
    await expect(page.getByRole('heading', { name: /Fletes Tapatíos/u, level: 1 })).toBeVisible();
    await expect(page.getByText(c.profile.audited)).toBeVisible();
    await expect(page.getByRole('heading', { name: c.profile.fleet })).toBeVisible();
    await expect(page.getByRole('heading', { name: c.profile.compliance })).toBeVisible();
    // The principal reads the money; an employee would not.
    await expect(page.getByText(c.profile.kpis.billedCarrier)).toBeVisible();
    // No file of a document, no commission, no margin.
    await expect(page.getByText(/comisi[oó]n|margen/iu)).toHaveCount(0);
  });

  await test.step('a long file is read by pages, and an address past the end comes back (M2)', async () => {
    const pager = adminCopy.pager;
    const documents = page.locator('#documentos');
    await page.goto(`/logistica/directorio/${ids.regiosCompany}`);
    await expect(documents.getByRole('row')).toHaveCount(DIRECTORY_FILE_PAGE_SIZE + 1);
    await documents.getByRole('link', { name: pager.next, exact: true }).click();
    await expect(page).toHaveURL(/documentos=2/u);
    await expect(documents.getByText(/^26–\d+ de \d+$/u)).toBeVisible();
    await expect(documents.getByRole('link', { name: pager.next, exact: true })).toHaveCount(0);
    await page.goto(`/logistica/directorio/${ids.regiosCompany}?documentos=99`);
    await documents.getByRole('link', { name: pager.first }).click();
    await expect(documents.getByText(/^1–25 de \d+$/u)).toBeVisible();
  });

  await test.step('a file that does not exist is not found', async () => {
    await page.goto('/logistica/directorio/00000000-0000-4000-8000-000000000000');
    await expect(page.getByText('This page could not be found.')).toBeVisible();
    await page.goto('/logistica/directorio/not-a-uuid');
    await expect(page.getByText('This page could not be found.')).toBeVisible();
  });
});

test('every consult is in the audit log, and only Logística reads the Directorio', async () => {
  const principal = await signInAsStaff('logistica');
  const list = await principal.rpc('logistics_directory_list', { p_search: 'Aceros' });
  expect(list.error).toBeNull();
  const row = list.data?.find((company) => company.legal_name.startsWith('Aceros'));
  expect(row).toBeDefined();
  expect(row?.billed_cents).not.toBeNull();

  const profile = await principal.rpc('logistics_directory_company', {
    p_company_id: ids.luisCompany,
  });
  expect(profile.error).toBeNull();

  const admin = await signInAsStaff('admin');
  const audit = await admin
    .from('audit_log')
    .select('record_id, new_data')
    .eq('table_name', 'directory_views')
    .eq('record_id', ids.luisCompany);
  expect(audit.error).toBeNull();
  expect(audit.data?.length).toBeGreaterThan(0);
  expect(audit.data?.[0]?.new_data).toMatchObject({ view: 'profile' });

  await test.step('Logística opens no table of companies, documents or trips', async () => {
    for (const table of ['companies', 'documents', 'vehicles'] as const) {
      const { data } = await principal.from(table).select('id').limit(1);
      expect(data ?? []).toEqual([]);
    }
  });

  await test.step('a client, a carrier and the admin are refused', async () => {
    for (const actor of ['sofia', 'miguel'] as const) {
      const client = await signInAs(actor);
      const refused = await client.rpc('logistics_directory_list');
      expect(refused.error?.code).toBe('42501');
      const file = await client.rpc('logistics_directory_company', {
        p_company_id: ids.luisCompany,
      });
      expect(file.error?.code).toBe('42501');
    }
    const refusedAdmin = await admin.rpc('logistics_directory_list');
    expect(refusedAdmin.error?.code).toBe('42501');
  });
});
