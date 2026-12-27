import { expect, test, type Page } from '@playwright/test';
import { emailChangeCopy, uiCopy } from '@transport/shared';

import { signInAs, signsIn } from '../support/actors';
import { createClientEmployee } from '../support/employees';
import { hasEmail, waitForEmailCode } from '../support/mailpit';
import { signInOnWeb } from '../support/web';

// "Mi cuenta" (Y2): an employee of a client changes the email they sign in
// with. Nothing changes until the current and the new address confirm; the
// link asks before confirming and signs nobody in; and asking for an address
// that has an account shows exactly what any other one shows. Everything is
// created here, in the company of luis.ramirez@demo.test.

const c = emailChangeCopy;
const SUBJECT = 'Confirma el cambio de correo';
const run = Date.now();
const password = 'Prueba1234';
const options = { locale: 'es-MX', timezoneId: 'America/Mexico_City' };
const address = (name: string) => `${name}.y2.${run}@demo.test`;

const pendingPanel = (page: Page) => page.getByTestId('email-change-pending');

async function ask(page: Page, email: string): Promise<void> {
  await page.getByLabel(c.field).fill(email);
  await page.getByRole('button', { name: c.submit }).click();
}

test('an employee changes their email, and only once both addresses confirm', async ({
  page,
  browser,
}) => {
  const luis = await signInAs('luis');
  const old = address('mariana');
  const next = address('mariana.nueva');
  await createClientEmployee(luis, {
    fullName: 'Mariana Ortiz Peña',
    email: old,
    password,
    permissions: ['loads.view'],
  });

  await test.step('they open Mi cuenta from the account menu', async () => {
    await signInOnWeb(page, { email: old, password });
    await page.getByRole('button', { name: uiCopy.account }).click();
    await page.getByRole('link', { name: c.nav }).click();
    await expect(page).toHaveURL(/\/cliente\/cuenta$/u);
    await expect(page.getByRole('heading', { name: c.title, level: 1 })).toBeVisible();
    await expect(page.getByText(old, { exact: true })).toBeVisible();
  });

  await test.step('a refused request keeps what they typed', async () => {
    await ask(page, 'mariana@');
    await expect(page.getByLabel(c.field)).toHaveValue('mariana@');
    await expect(page.getByLabel(c.field)).toHaveAttribute('aria-invalid', 'true');
    await ask(page, old);
    await expect(page.getByText(c.errors.same)).toBeVisible();
    await expect(pendingPanel(page)).toHaveCount(0);
  });

  await test.step('they ask, and still sign in with the old one', async () => {
    await ask(page, next);
    await expect(pendingPanel(page)).toContainText(c.request.inboxes(old, next));
    await expect(pendingPanel(page)).toContainText(c.request.still(old));
    expect(await signsIn(old, password)).toBe(true);
    expect(await signsIn(next, password)).toBe(false);
  });

  await test.step('the link of the new address asks first, then confirms half', async () => {
    const mail = await waitForEmailCode(next, SUBJECT);
    // A stranger at a mistyped address does not learn whose account it is.
    expect(mail.html).not.toContain(old);
    const link = /\/confirmar-correo\?token_hash=[\w-]+/u.exec(mail.html)?.[0] ?? '';
    const phone = await (await browser.newContext(options)).newPage();
    await phone.goto(link);
    const confirm = phone.getByRole('button', { name: c.link.submit });
    await expect(confirm).toBeVisible();
    await confirm.click();
    await expect(phone.getByText(c.link.half)).toBeVisible();
    // It signs nobody in, and the email is still the old one.
    await phone.goto('/cliente');
    await expect(phone).toHaveURL(/\/login/u);
    expect(await signsIn(old, password)).toBe(true);
    expect(await signsIn(next, password)).toBe(false);
    // The same link does not work twice.
    await phone.goto(link);
    await phone.getByRole('button', { name: c.link.submit }).click();
    await expect(phone.getByText(c.link.error)).toBeVisible();
    await phone.context().close();
  });

  await test.step('the code of the current address finishes it', async () => {
    const { code } = await waitForEmailCode(old, SUBJECT);
    await page.reload();
    await page.getByText(c.codes.summary).click();
    const form = page.locator('form').filter({ has: page.getByLabel(c.codes.current(old)) });
    const field = page.getByLabel(c.codes.current(old));
    const wrong = code === '000000' ? '111111' : '000000';
    await field.fill(wrong);
    await form.getByRole('button', { name: c.codes.submit }).click();
    await expect(form.getByText(c.errors.code)).toBeVisible();
    await expect(field).toHaveValue(wrong);
    await field.fill(code);
    await form.getByRole('button', { name: c.codes.submit }).click();
    await expect(page.getByText(c.changed(next))).toBeVisible();
    await expect(pendingPanel(page)).toHaveCount(0);
    expect(await signsIn(old, password)).toBe(false);
    expect(await signsIn(next, password)).toBe(true);
  });

  await test.step('their administrator reads the new one in Equipo', async () => {
    const { data } = await luis.rpc('client_team');
    const emails = data?.map((member) => member.email);
    expect(emails).toContain(next);
    expect(emails).not.toContain(old);
  });
});

test('an address that has an account looks like any other', async ({ page }) => {
  const luis = await signInAs('luis');
  const own = address('diego');
  const taken = 'sofia.trevino@demo.test';
  await createClientEmployee(luis, {
    fullName: 'Diego Salinas Mora',
    email: own,
    password,
    permissions: [],
  });
  await signInOnWeb(page, { email: own, password });
  await page.goto('/cliente/cuenta');
  await ask(page, taken);
  // The same words as in the test above, now and after a reload.
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await expect(pendingPanel(page)).toContainText(c.request.inboxes(own, taken));
    await expect(pendingPanel(page)).toContainText(c.request.still(own));
  }
  // Asking again too soon answers the same as for a free one.
  await ask(page, address('diego.otra'));
  await expect(page.getByText(/^Espera \d+ segundos? para pedirlo otra vez\.$/u)).toBeVisible();
  expect(await hasEmail(taken, SUBJECT)).toBe(false);
  expect(await signsIn(own, password)).toBe(true);
});

test('only the employees of a client have it', async ({ page }) => {
  await signInOnWeb(page, 'luis');
  await page.getByRole('button', { name: uiCopy.account }).click();
  await expect(page.getByRole('link', { name: c.nav })).toHaveCount(0);
  await page.goto('/cliente/cuenta');
  await expect(page).toHaveURL(/\/cliente$/u);
});
