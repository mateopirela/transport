import { randomBytes } from 'node:crypto';

import { expect, test, type Page } from '@playwright/test';
import {
  adminCopy,
  authCopy,
  carrierWebCopy,
  chatCopy,
  clientTripsCopy,
  secondFactorCopy,
  tripDocumentKindLabels,
} from '@transport/shared';

import { testMoralRfc } from '../support/data';
import { ids } from '../support/demo';
import { unusedCode } from '../support/totp';
import { acceptTermsOnWeb, sameAddressAsFiscal, SAMPLE_PDF } from '../support/web';
import { rehearsalAccount, signInOnAws, submitSignIn } from './accounts';
import { confirmSimulatorAccount, deleteSimulatorAccount, simulatorEmail } from './cognito-admin';

// What the rehearsal writes (AWS18, docs/runbook-corte-aws.md §3.1): the chat
// over AppSync Events, a file in S3, an account registered in Cognito and the
// admin's authenticator app. Each run starts from a new copy of the seed, so
// nothing here cleans the database.

const run = Date.now();

/** Resolves with the first AppSync Events signal `page` gets from now on. */
function nextRealtimeSignal(sockets: () => number): Promise<void> {
  const before = sockets();
  return expect.poll(sockets, { message: 'an AppSync Events signal' }).toBeGreaterThan(before);
}

/** Counts the `data` frames of the page's AppSync Events socket, and its joins. */
function watchRealtime(page: Page): { signals: () => number; joins: () => number } {
  let signals = 0;
  let joins = 0;
  page.on('websocket', (socket) => {
    if (!new URL(socket.url()).hostname.includes('.appsync-realtime-api.')) return;
    socket.on('framereceived', ({ payload }) => {
      const { type } = JSON.parse(String(payload)) as { type?: string };
      if (type === 'data') signals += 1;
      if (type === 'subscribe_success') joins += 1;
    });
  });
  return { signals: () => signals, joins: () => joins };
}

test('chat: a message reaches the other side by AppSync Events, without a reload', async ({
  page,
  browser,
}) => {
  const ana = page;
  const anaRealtime = watchRealtime(ana);
  await signInOnAws(ana, 'ana');
  await ana.goto(`/cliente/viajes/${ids.unloadingTrip}`);
  await expect.poll(anaRealtime.joins).toBeGreaterThan(0);

  const andreaContext = await browser.newContext();
  const andrea = await andreaContext.newPage();
  const andreaRealtime = watchRealtime(andrea);
  await signInOnAws(andrea, 'andrea');
  await andrea.goto(`/transportista/viajes/${ids.unloadingTrip}`);
  await expect.poll(andreaRealtime.joins).toBeGreaterThan(0);

  const question = `Ensayo AWS ${run}: ¿ya terminaron de descargar?`;
  const answer = `Ensayo AWS ${run}: falta una tarima.`;

  const toAna = nextRealtimeSignal(anaRealtime.signals);
  await andrea.getByPlaceholder(chatCopy.placeholder).fill(question);
  await andrea.getByRole('button', { name: chatCopy.send, exact: true }).click();
  await toAna;
  await expect(ana.getByText(question)).toBeVisible();

  const toAndrea = nextRealtimeSignal(andreaRealtime.signals);
  await ana.getByPlaceholder(chatCopy.placeholder).fill(answer);
  await ana.getByRole('button', { name: chatCopy.send, exact: true }).click();
  await toAndrea;
  await expect(andrea.getByText(answer)).toBeVisible();
  await andreaContext.close();
});

test('files: a trip document goes to S3 and only the trip reads it back', async ({
  page,
  browser,
}) => {
  const upload = clientTripsCopy.documents.upload;
  const linkName = `${tripDocumentKindLabels.carta_porte} · ${SAMPLE_PDF.name}`;

  await signInOnAws(page, 'andrea');
  await page.goto(`/transportista/viajes/${ids.unloadingTrip}`);
  const form = page
    .locator('form')
    .filter({ has: page.getByRole('button', { name: upload.submit }) });
  await form.getByLabel(upload.kind).selectOption('carta_porte');
  await form.getByLabel(upload.file).setInputFiles(SAMPLE_PDF);
  const put = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      new URL(response.url()).hostname.endsWith('.amazonaws.com'),
  );
  await form.getByRole('button', { name: upload.submit }).click();
  expect((await put).status()).toBe(200);
  await expect(page.getByText(carrierWebCopy.trips.documents.done)).toBeVisible();

  // Ana, the client of the trip, opens it: a short-lived S3 URL, same bytes.
  const anaContext = await browser.newContext();
  const ana = await anaContext.newPage();
  await signInOnAws(ana, 'ana');
  await ana.goto(`/cliente/viajes/${ids.unloadingTrip}`);
  const href = await ana.getByRole('link', { name: linkName }).first().getAttribute('href');
  if (!href) throw new Error('The uploaded document has no link.');
  const opened = await ana.request.get(href, { maxRedirects: 0 });
  expect(opened.status()).toBe(307);
  const signed = new URL(opened.headers().location ?? '');
  expect(signed.protocol).toBe('https:');
  expect(signed.hostname).toMatch(/\.s3\.(?:us-east-1\.)?amazonaws\.com$/u);
  const file = await fetch(signed);
  expect(file.status).toBe(200);
  expect(Buffer.from(await file.arrayBuffer()).equals(SAMPLE_PDF.buffer)).toBe(true);
  // Without its signature S3 gives nothing.
  expect((await fetch(`${signed.origin}${signed.pathname}`)).status).toBe(403);
  await anaContext.close();

  // Luis, another client, with the same link: not found.
  const luisContext = await browser.newContext();
  const luis = await luisContext.newPage();
  await signInOnAws(luis, 'luis');
  expect((await luis.request.get(href, { maxRedirects: 0 })).status()).toBe(404);
  await luisContext.close();
});

// The next two type passwords and show an authenticator key: no screenshots,
// because the report is an artifact of a public repository.
test.describe('accounts', () => {
  test.use({ screenshot: 'off' });

  test.describe('sign-up and recovery', () => {
    const email = simulatorEmail(`aws18-${run}`);
    let created = false;

    test.afterAll(async () => {
      if (created) await deleteSimulatorAccount(email);
    });

    test('an account registers in Cognito, gets its company, and asks for a new password', async ({
      page,
      browser,
    }) => {
      const f = authCopy.fields;
      const account = { email, password: `Re${randomBytes(12).toString('hex')}1` };
      const person = 'Ensayo Registro';

      await page.goto('/registro');
      await page.getByLabel(f.fullName).fill(person);
      await page.getByLabel(f.phone).fill('8112345678');
      await page.getByLabel(f.email).fill(account.email);
      await page.getByLabel(f.password, { exact: true }).fill(account.password);
      await page.getByLabel(f.passwordConfirmation).fill(account.password);
      await page.getByRole('button', { name: authCopy.signUp.next }).click();
      await page.getByLabel(f.personTypeMoral).check();
      await page.getByLabel(f.legalName).fill(`Ensayo AWS ${run}, S.A. de C.V.`);
      await page.getByLabel(f.rfc).fill(testMoralRfc(run));
      await page.getByLabel(f.legalRepresentativeName).fill(person);
      await page.getByLabel(f.fiscalStreet).fill('Av. Constitución');
      await page.getByLabel(f.fiscalExteriorNumber).fill('400');
      await page.getByLabel(f.fiscalNeighborhood).fill('Centro');
      await page.getByLabel(f.fiscalPostalCode).fill('64000');
      await page.getByLabel(f.fiscalMunicipality).fill('Monterrey');
      await page.getByLabel(f.fiscalState).selectOption('Nuevo León');
      await sameAddressAsFiscal(page);
      await acceptTermsOnWeb(page);
      await page.getByRole('button', { name: authCopy.signUp.submit }).click();
      await expect(page).toHaveURL(/\/verificar-correo$/u);
      created = true;

      // Cognito sent a code and refuses another one.
      await page.getByLabel(f.emailCode).fill('000000');
      await page.getByRole('button', { name: authCopy.emailCode.submit }).click();
      await expect(page.getByText(authCopy.emailCode.wrongCode)).toBeVisible();

      // Nobody reads that mailbox: the job confirms the account instead.
      await confirmSimulatorAccount(account.email);
      await submitSignIn(page, account);
      // cognito_sync_account created the profile and registered the company.
      await expect(page).toHaveURL(/\/cuenta-en-revision/u);

      const other = await browser.newContext();
      const recovery = await other.newPage();
      await recovery.goto('/recuperar');
      await recovery.getByLabel(f.email).fill(account.email);
      await recovery.getByRole('button', { name: authCopy.forgotPassword.submit }).click();
      await expect(recovery).toHaveURL(/\/recuperar\/codigo$/u);
      // Cognito says where it sent the code, masked: the code really went out.
      await expect(recovery.getByText(/s\*+@s\*+/u)).toBeVisible();
      await recovery.getByLabel(f.emailCode).fill('000000');
      const newPassword = `Re${randomBytes(12).toString('hex')}2`;
      await recovery.getByLabel(f.newPassword, { exact: true }).fill(newPassword);
      await recovery.getByLabel(f.passwordConfirmation).fill(newPassword);
      await recovery.getByRole('button', { name: authCopy.recoveryCode.submit }).click();
      await expect(recovery.getByText(authCopy.emailCode.wrongCode)).toBeVisible();
      await other.close();
    });
  });

  test('admin: enrolls an authenticator app and only enters the panel with its code', async ({
    page,
  }) => {
    const c = secondFactorCopy;
    const admin = rehearsalAccount('admin');

    // The password alone opens only the enrollment.
    await submitSignIn(page, admin);
    await expect(page).toHaveURL(/\/segundo-factor/u);
    await page.goto('/admin/usuarios');
    await expect(page).toHaveURL(/\/segundo-factor\?next=%2Fadmin%2Fusuarios$/u);
    await page.getByRole('button', { name: c.enroll.start }).click();
    const key = (await page.getByLabel(c.enroll.secretLabel).textContent())?.trim() ?? '';
    // Not expect(key): a failure would print the key in the public log.
    if (!/^[A-Z2-7]{16,}$/u.test(key)) throw new Error('The enrollment shows no base32 key.');
    await page.getByLabel(c.codeLabel).fill(await unusedCode(key));
    await page.getByRole('button', { name: c.enroll.submit }).click();

    // Cognito signs the account out: aal2 only comes from a sign-in with the code.
    await expect(page).toHaveURL(/\/login\?/u);
    await submitSignIn(page, admin, '/admin/usuarios');
    await expect(page).toHaveURL(/\/login\/codigo/u);
    await page.getByLabel(c.codeLabel).fill(await unusedCode(key));
    await page.getByRole('button', { name: c.challenge.submit }).click();
    await expect(page).toHaveURL(/\/admin\/usuarios$/u);
    await expect(page.getByRole('heading', { name: adminCopy.users.title })).toBeVisible();
    // admin_list_users answered: the seed's accounts are in the list.
    await expect(page.getByText('ana.garza@demo.test').first()).toBeVisible();
  });
});
