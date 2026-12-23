import { expect, test, type Page } from '@playwright/test';
import {
  authCopy,
  clientAdminTransferCopy,
  clientTeamCopy,
  clientTeamEventText,
} from '@transport/shared';

import { signInAs } from '../support/actors';
import { DEMO_PASSWORD } from '../support/demo';
import { waitForConfirmationPath } from '../support/mailpit';
import { acceptTermsOnWeb, confirmDialog, signInOnWeb } from '../support/web';

// Transferring the administration of a client (N9). The main administrator
// (sofia.trevino@demo.test) gives it to an employee with her password typed
// again and stays as an employee; then Logística, who writes why and what it
// checked, gives it back to her and the other one is out at once. The company
// ends as it started, so the specs that follow find Sofía in charge.

const t = clientAdminTransferCopy;
const c = clientTeamCopy;
const f = authCopy.fields;
const run = Date.now();
const successor = {
  fullName: 'Renata Cavazos Garza',
  email: `renata.e2e.${run}@demo.test`,
  password: 'Prueba1234',
};
const reason = 'Renata dejó la empresa y el representante legal nombró a Sofía.';

async function openMember(page: Page, name: string): Promise<void> {
  await page.goto('/cliente/equipo');
  await page.getByRole('link', { name, exact: true }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
}

test('the administration of a client goes to an employee and Logística recovers it', async ({
  page,
  browser,
}) => {
  const sofia = await signInAs('sofia');
  const { data: me } = await sofia.auth.getUser();
  const { data: profile } = await sofia
    .from('profiles')
    .select('company_id, full_name')
    .eq('id', me.user?.id ?? '')
    .single();
  const companyId = profile?.company_id ?? '';
  const sofiaName = profile?.full_name ?? '';
  const options = { locale: 'es-MX', timezoneId: 'America/Mexico_City' };
  const other = await (await browser.newContext(options)).newPage();
  const desk = await (await browser.newContext(options)).newPage();

  await test.step('an employee without permissions joins the team', async () => {
    const { data } = await sofia.rpc('create_client_employee_invitation', {
      p_invitee_name: successor.fullName,
      p_perms: [],
    });
    const link = `/invitacion/${data?.[0]?.token ?? ''}`;
    await other.goto(link);
    await other.getByLabel(f.email).fill(successor.email);
    await other.getByLabel(f.password, { exact: true }).fill(successor.password);
    await other.getByLabel(f.passwordConfirmation).fill(successor.password);
    await acceptTermsOnWeb(other);
    await other.getByRole('button', { name: c.landing.submit }).click();
    await expect(other.getByText(c.landing.checkEmail)).toBeVisible();
    await other.goto(await waitForConfirmationPath(successor.email));
    await other.getByRole('button', { name: c.landing.join }).click();
    await expect(other).toHaveURL(/\/cliente$/u);
  });

  await test.step('the main administrator transfers it, with her password', async () => {
    await signInOnWeb(page, 'sofia');
    await openMember(page, successor.fullName);
    const password = page.getByLabel(t.transfer.passwordLabel);
    const submit = page.getByRole('button', { name: t.transfer.submit });
    await submit.click();
    await expect(page.getByText(t.errors.passwordRequired)).toBeVisible();
    await password.fill('OtraClave99');
    await submit.click();
    await confirmDialog(page, t.transfer.confirm);
    await expect(page.getByText(t.errors.wrongPassword)).toBeVisible();
    await password.fill(DEMO_PASSWORD);
    await submit.click();
    await confirmDialog(page, t.transfer.confirm);
    await expect(page).toHaveURL(/\/cliente\/notificaciones$/u);
    await expect(page.getByText(t.notice.handedOver.title).first()).toBeVisible();
    // She stays as an employee and no longer opens the team.
    await page.goto('/cliente/equipo');
    await expect(page).toHaveURL(/\/cliente$/u);
  });

  await test.step('the new administrator runs the team', async () => {
    await other.goto('/cliente/equipo');
    await expect(
      other
        .getByRole('row', { name: new RegExp(successor.fullName, 'u') })
        .getByText(c.members.principal),
    ).toBeVisible();
    await openMember(other, sofiaName);
    await expect(other.getByRole('button', { name: c.member.deactivate })).toBeVisible();
  });

  await test.step('Logística gives it back, with both checks and the reason', async () => {
    await signInOnWeb(desk, 'logistica');
    await desk.goto(`/logistica/directorio/${companyId}`);
    const form = desk.locator('form').filter({ has: desk.getByLabel(t.recovery.choose) });
    // A link for somebody without an account; the transfer revokes it.
    await desk.getByLabel(t.recovery.invite.nameLabel).fill('Persona Nueva');
    await desk.getByRole('button', { name: t.recovery.invite.submit }).click();
    await expect(desk.getByTestId('client-invitation-link')).toHaveValue(/\/invitacion\//u);
    await form.getByRole('button', { name: t.recovery.submit }).click();
    await expect(form.getByText(t.errors.unverified).first()).toBeVisible();
    await expect(form.getByText(t.errors.reason)).toBeVisible();
    await form
      .getByLabel(t.recovery.choose)
      .selectOption({ label: `${sofiaName} · sofia.trevino@demo.test` });
    await form.getByLabel(t.recovery.identity).check();
    await form.getByLabel(t.recovery.representation).check();
    await form.getByLabel(t.recovery.reason, { exact: true }).fill(reason);
    await form.getByRole('button', { name: t.recovery.submit }).click();
    await confirmDialog(desk, t.recovery.confirm);
    await expect(desk.getByText(`${t.recovery.current}: ${sofiaName}`)).toBeVisible();
  });

  await test.step('the previous administrator is out at once', async () => {
    await other.goto('/cliente/equipo');
    await expect(other).not.toHaveURL(/\/cliente/u);
  });

  await test.step('the team is hers again and the history says who and why', async () => {
    await page.goto('/cliente/equipo');
    await expect(page.getByText(c.pending.title)).toHaveCount(0);
    const history = page.getByRole('region', { name: c.history.title });
    await expect(
      history.getByText(
        clientTeamEventText('admin_transferred', { actor: sofiaName, subject: successor.fullName }),
      ),
    ).toBeVisible();
    await expect(history.getByText(`nombró administrador principal a ${sofiaName}`)).toBeVisible();
    await expect(history.getByText(c.history.reason(reason))).toBeVisible();
  });
  await other.context().close();
  await desk.context().close();
});
