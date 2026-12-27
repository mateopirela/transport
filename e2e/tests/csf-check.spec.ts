import { expect, test, type Page } from '@playwright/test';
import {
  CSF_CHECK_SETTING,
  csfCheckCopy,
  logisticsVerificationCopy,
  verificationStatusLabels,
  type CsfCheckMode,
} from '@transport/shared';

import { signInAs, signInAsStaff } from '../support/actors';
import { confirmDialog, signInOnWeb } from '../support/web';

// The switch of the constancia against the SAT (M3, M-D3). It ships off. The
// admin turns it on in Ajustes; only then the companies read the notice next
// to the upload, and the queue says what is approved on its own. Nothing here
// asks the SAT: the job that calls check-csf needs the secrets of the
// dispatcher, which this stack does not have. What approves a document and what
// does not is in pgTAP (139) and in the tests of the function.

const c = csfCheckCopy;

test.afterEach(async () => {
  const admin = await signInAsStaff('admin');
  const { error } = await admin.rpc('admin_set_platform_setting', {
    p_key: CSF_CHECK_SETTING,
    p_value: 'off',
  });
  expect(error).toBeNull();
});

async function choose(admin: Page, mode: CsfCheckMode): Promise<void> {
  const setting = admin.getByTestId('csf-check-setting');
  await setting.getByLabel(c.setting.label).selectOption(mode);
  await setting.getByRole('button', { name: c.setting.save }).click();
  await confirmDialog(admin, c.setting.save);
  await expect(setting.getByText(c.setting.done)).toBeVisible();
}

test('the switch ships off, and the notice and the queue follow it', async ({ browser, page }) => {
  await signInOnWeb(page, 'admin');
  const logisticsContext = await browser.newContext();
  const logistics = await logisticsContext.newPage();
  await signInOnWeb(logistics, 'logistica');

  await test.step('off: nothing is approved on its own', async () => {
    await page.goto('/admin/ajustes#constancias');
    await expect(
      page.getByTestId('csf-check-setting').getByText(c.setting.modes.off).first(),
    ).toBeVisible();
    await logistics.goto('/logistica/directorio/verificacion');
    await expect(logistics.getByText(c.queue.description('off'))).toBeVisible();
  });

  await test.step('only checking: still nothing is approved', async () => {
    await choose(page, 'check');
    await logistics.reload();
    await expect(logistics.getByText(c.queue.description('check'))).toBeVisible();
  });

  await test.step('checking and approving: the queue says so', async () => {
    await choose(page, 'approve');
    await logistics.reload();
    await expect(logistics.getByText(c.queue.description('approve'))).toBeVisible();
  });

  await logisticsContext.close();
});

test('Logística sends back a constancia that was approved on its own', async ({ page }) => {
  // The seed's constancia of Empaques Plásticos reads as approved on its own:
  // approving one here would need the SAT (see above).
  const row = page.locator('#solas').getByRole('row').filter({ hasText: 'Empaques Plásticos' });
  await signInOnWeb(page, 'logistica');

  await test.step('the queue lists it apart from what waits', async () => {
    await page.goto('/logistica/directorio/verificacion');
    await expect(page.getByRole('heading', { name: c.approvals.title })).toBeVisible();
    await expect(row).toContainText(c.approvals.inForce);
  });

  const document = page
    .getByRole('listitem')
    .filter({ has: page.getByTestId('csf-check') })
    .filter({ hasText: 'Constancia de situación fiscal' });

  await test.step('its file says who approved it, and going back needs a reason', async () => {
    await row.getByRole('link', { name: new RegExp(c.approvals.open, 'u') }).click();
    await expect(document.getByTestId('csf-check')).toContainText(c.check.states.passed);
    await document.getByLabel(c.revert.reason).fill('El domicilio impreso no se lee.');
    await document.getByRole('button', { name: c.revert.submit }).click();
    await confirmDialog(page, c.revert.submit);
    await expect(document.getByText(/No se vuelve a aprobar sola/u)).toBeVisible();
    await page.goto('/logistica/directorio/verificacion');
    await expect(row).toContainText(c.approvals.reverted);
  });

  await test.step('a person approves it, as any other document', async () => {
    const v = logisticsVerificationCopy;
    await page
      .locator('#documentos')
      .getByRole('row')
      .filter({ hasText: 'Empaques Plásticos' })
      .getByRole('link', { name: new RegExp(v.queue.review, 'u') })
      .click();
    await document.getByRole('button', { name: v.decisions.approve, exact: true }).click();
    await confirmDialog(page, v.decisions.confirm.approveDocument.confirm);
    await expect(document.getByText(verificationStatusLabels.approved)).toBeVisible();
    await expect(document.getByRole('button', { name: c.revert.submit })).toHaveCount(0);
  });
});

test('only the admin changes the switch, and only to a mode it knows', async () => {
  for (const user of ['sofia', 'jorge'] as const) {
    const client = await signInAs(user);
    const { error } = await client.rpc('admin_set_platform_setting', {
      p_key: CSF_CHECK_SETTING,
      p_value: 'approve',
    });
    expect(error?.code).toBe('42501');
    expect((await client.rpc('logistics_automatic_approvals')).error?.code).toBe('42501');
    expect((await client.from('document_source_checks').select('document_id')).data ?? []).toEqual(
      [],
    );
  }
  const admin = await signInAsStaff('admin');
  const { error } = await admin.rpc('admin_set_platform_setting', {
    p_key: CSF_CHECK_SETTING,
    p_value: 'todo',
  });
  expect(error).not.toBeNull();
});
