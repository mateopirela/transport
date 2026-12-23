import { expect, test, type Page } from '@playwright/test';
import { CSF_CHECK_SETTING, csfCheckCopy, type CsfCheckMode } from '@transport/shared';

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
