import { expect, test, type Page } from '@playwright/test';
import {
  carrierWebCopy,
  chatCopy,
  clientTripsCopy,
  tripDocumentKindLabels,
} from '@transport/shared';

import { ids } from '../support/demo';
import { SAMPLE_PDF } from '../support/web';
import { signInOnAws } from './accounts';

// What the rehearsal writes (AWS18, docs/runbook-corte-aws.md §3.1): the chat
// over AppSync Events and a file in S3 (the accounts: account-writes.spec.ts).
// Each run starts from a new copy of the seed, so nothing here cleans up.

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
    { timeout: 30_000 },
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
