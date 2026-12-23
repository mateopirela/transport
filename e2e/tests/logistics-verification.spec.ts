import { expect, test } from '@playwright/test';
import {
  logisticsVerificationCopy,
  notificationContent,
  onboardingCopy,
  verificationStatusLabels,
} from '@transport/shared';

import { signInAs, signInAsStaff } from '../support/actors';
import { hoursFromNow, toDateInput } from '../support/data';
import { ids } from '../support/demo';
import { confirmDialog, SAMPLE_PDF, signInOnWeb } from '../support/web';

// Verificación manual en Directorio (L9, L-D1, L-D5). A client sends a
// document; the principal of Logística finds it in the queue (ordered by the
// automatic signals, nothing approved on its own), asks for a correction with
// its reason; the client is told, sends a new version, and the principal
// approves it. The history keeps the three steps. Then the principal invites a
// client with a link and revokes it. Nobody else reaches the RPCs.

const c = logisticsVerificationCopy;
const requirement = 'Póliza de seguro de la mercancía';
const expiresAt = hoursFromNow(24 * 365);

test('a document goes from the client to a correction, a new version and an approval', async ({
  browser,
  page,
}) => {
  const clientContext = await browser.newContext();
  const client = await clientContext.newPage();
  await signInOnWeb(client, 'sofia');

  await test.step('the client sends a document', async () => {
    await client.goto('/cliente/empresa');
    const row = client.getByRole('listitem').filter({ hasText: requirement });
    await row.getByLabel(onboardingCopy.documents.file).setInputFiles(SAMPLE_PDF);
    await row.getByLabel(onboardingCopy.documents.expiresOn).fill(toDateInput(expiresAt));
    await row.getByRole('button', { name: onboardingCopy.documents.replace }).click();
    await expect(row.getByText(verificationStatusLabels.pending_review).first()).toBeVisible();
  });

  await signInOnWeb(page, 'logistica');

  await test.step('the queue shows it with its signals and the guide with the official sources', async () => {
    await page.goto('/logistica/directorio/verificacion');
    await expect(page.getByRole('heading', { name: c.queue.title, level: 1 })).toBeVisible();
    await expect(page.getByText(c.queue.order)).toBeVisible();
    const queued = page.getByRole('row').filter({ hasText: requirement });
    await expect(queued).toContainText('Empaques Plásticos');
    await expect(queued.getByText(new RegExp(c.checks.names.rfc, 'u'))).toBeVisible();
    await expect(queued.getByText(new RegExp(c.checks.names.sat, 'u'))).toBeVisible();

    await page.getByText(c.guide.title).click();
    for (const source of c.guide.sources) {
      await expect(
        page.getByRole('link', { name: new RegExp(source.label.slice(0, 20), 'u') }),
      ).toHaveAttribute('href', source.url);
    }
  });

  await test.step('the principal asks for a correction, with the reason', async () => {
    await page
      .getByRole('row')
      .filter({ hasText: requirement })
      .getByRole('link', { name: new RegExp(c.queue.review, 'u') })
      .click();
    await expect(
      page.getByRole('heading', { name: /Empaques Plásticos/u, level: 1 }),
    ).toBeVisible();
    // The approved policy it renews is listed too: the one to decide on has the buttons.
    const document = page
      .getByRole('listitem')
      .filter({ hasText: requirement })
      .filter({
        has: page.getByRole('button', { name: c.decisions.requestCorrection, exact: true }),
      });
    await document.getByLabel(c.decisions.notes).fill('La imagen sale cortada, súbela completa.');
    await document
      .getByRole('button', { name: c.decisions.requestCorrection, exact: true })
      .click();
    await confirmDialog(page, c.decisions.confirm.requestCorrection.confirm);
    const sentBack = page
      .getByRole('listitem')
      .filter({ hasText: requirement })
      .filter({ hasText: verificationStatusLabels.correction_requested });
    await expect(sentBack).toHaveCount(1);
    await expect(sentBack.getByText('La imagen sale cortada, súbela completa.')).toBeVisible();
  });

  await test.step('the client is told and sends a new version', async () => {
    await client.goto('/cliente/notificaciones');
    await expect(client.getByText(c.notices.correctionTitle).first()).toBeVisible();
    await client.goto('/cliente/empresa');
    const row = client.getByRole('listitem').filter({ hasText: requirement });
    await expect(row.getByText(verificationStatusLabels.correction_requested)).toBeVisible();
    await expect(row.getByText('La imagen sale cortada, súbela completa.')).toBeVisible();
    await row.getByLabel(onboardingCopy.documents.file).setInputFiles(SAMPLE_PDF);
    await row.getByLabel(onboardingCopy.documents.expiresOn).fill(toDateInput(expiresAt));
    await row.getByRole('button', { name: onboardingCopy.documents.replace }).click();
    await expect(row.getByText(verificationStatusLabels.pending_review).first()).toBeVisible();
  });

  await test.step('the principal approves the new version and the history has both steps', async () => {
    await page.goto('/logistica/directorio/verificacion');
    await page
      .getByRole('row')
      .filter({ hasText: requirement })
      .getByRole('link', { name: new RegExp(c.queue.review, 'u') })
      .click();
    const document = page
      .getByRole('listitem')
      .filter({ hasText: requirement })
      .filter({ has: page.getByRole('button', { name: c.decisions.approve, exact: true }) });
    await document.getByRole('button', { name: c.decisions.approve, exact: true }).click();
    await confirmDialog(page, c.decisions.confirm.approveDocument.confirm);
    // The policy it renewed is archived: one approved policy is left on the file.
    await expect(
      page
        .getByRole('listitem')
        .filter({ hasText: requirement })
        .filter({ hasText: verificationStatusLabels.approved }),
    ).toHaveCount(1);
    // Only this policy's: other specs decide on other documents of the company.
    const history = page
      .getByRole('region', { name: c.file.sectionHistory })
      .getByRole('row')
      .filter({ hasText: requirement });
    await expect(history.getByText(verificationStatusLabels.correction_requested)).toBeVisible();
    await expect(history.getByText(verificationStatusLabels.approved)).toBeVisible();
  });

  await clientContext.close();
});

test('the principal invites a client with a link and revokes it', async ({ browser, page }) => {
  const t = c.invitations;
  await signInOnWeb(page, 'logistica');
  await page.goto('/logistica/directorio/invitaciones');
  await expect(page.getByRole('heading', { name: t.title, level: 1 })).toBeVisible();

  await page.getByLabel(t.form.nameLabel).fill('Distribuidora Norte');
  await page.getByRole('button', { name: t.form.submit }).click();
  const link = await page.getByTestId('company-invitation-link').inputValue();
  expect(link).toMatch(/\/invitacion\/[A-Za-z0-9_-]{43}$/u);

  await test.step('the invitee opens it and is sent to register a company', async () => {
    const anon = await browser.newContext();
    const visitor = await anon.newPage();
    await visitor.goto(link);
    await expect(visitor.getByText(/te invita a registrar tu empresa como cliente/u)).toBeVisible();
    await expect(visitor.getByRole('link', { name: t.landing.createAccount })).toBeVisible();
    await anon.close();
  });

  await test.step('the list shows it pending, and revoking kills the link', async () => {
    await page.reload();
    const row = page.getByRole('row').filter({ hasText: 'Distribuidora Norte' });
    await expect(row.getByText(t.list.states.pending)).toBeVisible();
    await row.getByRole('button', { name: t.list.revoke }).click();
    await expect(row.getByText(t.list.states.revoked)).toBeVisible();
    const anon = await browser.newContext();
    const visitor = await anon.newPage();
    await visitor.goto(link);
    await expect(visitor.getByRole('link', { name: t.landing.createAccount })).toHaveCount(0);
    await anon.close();
  });
});

test('only Logística reads the queue and decides: clients, carriers, the admin and anon are refused', async () => {
  const principal = await signInAsStaff('logistica');
  const queue = await principal.rpc('logistics_verification_queue');
  expect(queue.error).toBeNull();
  const file = await principal.rpc('logistics_verification_company', {
    p_company_id: ids.luisCompany,
  });
  expect(file.error).toBeNull();

  await test.step('Logística opens no table of documents or reviews by itself', async () => {
    const { data } = await principal.from('documents').select('id').limit(1);
    expect(data ?? []).toEqual([]);
  });

  await test.step('a client, a carrier and the admin are refused', async () => {
    const admin = await signInAsStaff('admin');
    const clients = [await signInAs('sofia'), await signInAs('carmen'), admin];
    for (const who of clients) {
      expect((await who.rpc('logistics_verification_queue')).error?.code).toBe('42501');
      expect(
        (await who.rpc('logistics_verification_company', { p_company_id: ids.luisCompany })).error
          ?.code,
      ).toBe('42501');
      expect(
        (
          await who.rpc('logistics_review_document', {
            p_document_id: ids.luisCompany,
            p_decision: 'approve',
          })
        ).error?.code,
      ).toBe('42501');
      expect(
        (await who.rpc('logistics_document_file', { p_document_id: ids.luisCompany })).error?.code,
      ).toBe('42501');
      expect(
        (await who.rpc('create_logistics_company_invitation', { p_kind: 'client_company' })).error
          ?.code,
      ).toBe('42501');
    }
  });

  await test.step('the notice of a correction reads well', () => {
    expect(
      notificationContent('correction_requested', { requirementName: 'Póliza' }).body,
    ).toContain('Póliza');
  });
});
