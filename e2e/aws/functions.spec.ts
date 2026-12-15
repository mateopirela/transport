import { randomUUID } from 'node:crypto';

import { expect, test, type APIResponse, type Page } from '@playwright/test';
import {
  carrierLoadsCopy,
  carrierWebCopy,
  clientTripsCopy,
  freightInvoiceFailureLabels,
  freightInvoicesCopy,
  offersCopy,
  roadsCopy,
  sharedDocumentsCopy,
  shortCfdiUuid,
} from '@transport/shared';

import { syntheticCfdi } from '../../packages/shared/src/freight/cfdi-fixtures';
import { ids } from '../support/demo';
import { acceptPendingOffer, confirmDialog, SAMPLE_PDF } from '../support/web';
import { enrollSecondFactorOnAws, rehearsalAccount, signInOnAws, submitSignIn } from './accounts';

// The Lambda functions that act for a user (AWS21), from their screens, with
// the data in Aurora and the files in S3 (AWS23, docs/runbook-corte-aws.md
// §3.1): the road trace of a trip, a document shared with the client and the
// CFDI of both sides. An admin enrolls an authenticator app here: no
// screenshots, because the report is an artifact of a public repository.
test.use({ screenshot: 'off' });

/** The signed S3 URL a file route of the web redirects to. */
function signedS3Url(response: APIResponse): URL {
  expect(response.status()).toBe(307);
  const url = new URL(response.headers().location ?? '');
  expect(url.protocol).toBe('https:');
  expect(url.hostname).toMatch(/\.s3\.(?:us-east-1\.)?amazonaws\.com$/u);
  return url;
}

/** Picks the option of a select whose text mentions `text`. */
async function selectByText(select: ReturnType<Page['getByLabel']>, text: string) {
  const value = await select.locator('option', { hasText: text }).first().getAttribute('value');
  if (!value) throw new Error(`No option mentions ${text}`);
  await select.selectOption(value);
}

test('trip: offer, contract, assignment and the road trace of trip-route-path', async ({
  page,
  browser,
}) => {
  const andrea = page;
  await signInOnAws(andrea, 'andrea');

  await test.step('Andrea offers the proposed price of the GDL → MTY load', async () => {
    await andrea.goto(`/transportista/cargas/${ids.returnLoad}`);
    await andrea.getByText(carrierLoadsCopy.actions.acceptProposed, { exact: true }).click();
    await andrea.getByRole('button', { name: carrierWebCopy.offer.acceptProposedConfirm }).click();
    await expect(
      andrea.getByText(carrierLoadsCopy.negotiation.states.awaiting_shipper),
    ).toBeVisible();
  });

  const tripPath = await test.step('Luis accepts it and gets his trip', async () => {
    const context = await browser.newContext();
    const luis = await context.newPage();
    await signInOnAws(luis, 'luis');
    await luis.goto(`/cliente/cargas/${ids.returnLoad}`);
    await luis.getByRole('link', { name: offersCopy.board.open }).click();
    // The board has its own "Aceptar": wait for the negotiation to replace it.
    await expect(luis).toHaveURL(/\/negociaciones\//u);
    await acceptPendingOffer(luis);
    await luis.goto(`/cliente/cargas/${ids.returnLoad}`);
    const href = await luis
      .getByRole('link', { name: clientTripsCopy.loadLink })
      .getAttribute('href');
    const id = /\/cliente\/viajes\/([0-9a-f-]{36})/u.exec(href ?? '')?.[1];
    if (!id) throw new Error('The contracted load has no trip.');
    await context.close();
    return `/transportista/viajes/${id}`;
  });

  await test.step('Andrea assigns it and the Lambda answers about its trace', async () => {
    const assign = carrierWebCopy.trips.assign;
    await andrea.goto(tripPath);
    await selectByText(andrea.getByLabel(assign.unit), 'CS53-01');
    await selectByText(andrea.getByLabel(assign.operator), 'Pedro López');
    // The screen asks for the trace as soon as the trip has a route.
    const traced = andrea.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/funciones' &&
        (response.request().postData() ?? '').includes('trip-route-path'),
      { timeout: 60_000 },
    );
    await andrea.getByRole('button', { name: assign.submit }).click();
    await andrea.getByRole('button', { name: assign.confirm }).click();
    const answer = await traced;
    expect(answer.status()).toBe(200);
    const { source } = (await answer.json()) as { source?: string };
    expect(['road', 'approximate']).toContain(source);

    await andrea.goto(tripPath);
    await expect(andrea.getByText(roadsCopy.mandatory).first()).toBeVisible();
    if (source === 'road') {
      await expect(andrea.getByText(roadsCopy.truck.label).first()).toBeVisible();
    } else {
      // The function works, but no maps provider drew the route: its secret
      // has no MAPS_PROVIDER nor key (Mateo, infra/functions/edge/README.md).
      process.stdout.write(
        '::warning::trip-route-path answered "approximate": its secret has no maps provider, so trips keep the approximate trace (docs/runbook-corte-aws.md §2).\n',
      );
      await expect(andrea.getByText(roadsCopy.truck.unchecked).first()).toBeVisible();
    }
  });
});

test('shared document: the client opens the copied file from S3 and nobody else does', async ({
  page,
  browser,
}) => {
  // The file went from Supabase Storage to S3 with the copy (the demo source
  // step of aws-rehearsal.yml uploads it), as the real ones will.
  await signInOnAws(page, 'ana');
  await page.goto(`/cliente/viajes/${ids.unloadingTrip}`);
  const link = page.getByRole('link', {
    name: sharedDocumentsCopy.client.viewLabel('Constancia de situación fiscal'),
  });
  const href = await link.first().getAttribute('href');
  if (!href) throw new Error('The shared document has no link.');
  const signed = signedS3Url(await page.request.get(href, { maxRedirects: 0 }));
  expect(signed.pathname).toMatch(/^\/documents\//u);
  const file = await fetch(signed);
  expect(file.status).toBe(200);
  expect(await file.text()).toContain('Transport AWS23 shared document');
  expect((await fetch(`${signed.origin}${signed.pathname}`)).status).toBe(403);

  // Luis, another client, with the same link.
  const context = await browser.newContext();
  const luis = await context.newPage();
  await signInOnAws(luis, 'luis');
  expect((await luis.request.get(href, { maxRedirects: 0 })).status()).toBe(404);
  await context.close();
});

test('CFDI: the admin and the carrier upload theirs, each side downloads only its own', async ({
  page,
  browser,
}) => {
  const f = freightInvoicesCopy;
  const trip = ids.paidTrip;
  const clientUuid = randomUUID();
  const carrierUuid = randomUUID();
  const xmlFile = (xml: string) => ({
    name: 'cfdi.xml',
    mimeType: 'application/xml',
    buffer: Buffer.from(xml),
  });
  const clientCfdi = (receiverRfc: string) =>
    xmlFile(
      syntheticCfdi({
        issuerRfc: 'FUL201015AB1',
        receiverRfc,
        total: '40000.00',
        uuid: clientUuid,
      }),
    );

  await test.step('the admin uploads the CFDI of the client; a wrong receiver is refused', async () => {
    const admin = rehearsalAccount('adminNew');
    await submitSignIn(page, admin, '/admin/flete');
    await enrollSecondFactorOnAws(page, admin, '/admin/flete');
    const section = page.getByTestId(`freight-row-${trip}`).getByTestId('freight-client-invoice');
    await section.getByText(f.admin.upload, { exact: true }).click();
    const form = section.getByTestId('invoice-upload-fulmis_to_client');
    const send = async (receiverRfc: string) => {
      await form.getByLabel(f.admin.xml, { exact: true }).setInputFiles(clientCfdi(receiverRfc));
      await form.getByLabel(f.admin.pdf, { exact: true }).setInputFiles(SAMPLE_PDF);
      await form.getByRole('button', { name: f.admin.submit, exact: true }).click();
      await confirmDialog(page, f.admin.confirmSubmit);
    };
    await send('EPR170620HT4');
    await expect(form.getByText(freightInvoiceFailureLabels.receiver_mismatch)).toBeVisible();
    await send('ADN150301KQ7');
    await expect(section.getByTestId('invoice-fulmis_to_client')).toContainText(
      shortCfdiUuid(clientUuid),
    );
  });

  const jorgeContext = await browser.newContext();
  const jorge = await jorgeContext.newPage();
  await test.step('Jorge uploads the CFDI of the carrier', async () => {
    await signInOnAws(jorge, 'jorge');
    await jorge.goto('/transportista/cobranza');
    const row = jorge.getByTestId(`collections-row-${trip}`);
    await row.getByText(f.carrier.upload, { exact: true }).click();
    const form = row.getByTestId('invoice-upload-carrier_to_fulmis');
    await form.getByLabel(f.carrier.xml, { exact: true }).setInputFiles(
      xmlFile(
        syntheticCfdi({
          issuerRfc: 'TRN120210LP4',
          receiverRfc: 'FUL201015AB1',
          total: '38800.00',
          uuid: carrierUuid,
        }),
      ),
    );
    await form.getByRole('button', { name: f.carrier.submit, exact: true }).click();
    await expect(row.getByTestId('invoice-carrier_to_fulmis')).toContainText(
      shortCfdiUuid(carrierUuid),
    );
    await expect(jorge.getByText(shortCfdiUuid(clientUuid))).toHaveCount(0);
    const href = await row
      .getByRole('link', { name: f.download(f.downloadXml) })
      .getAttribute('href');
    if (!href) throw new Error('No link to the XML of the carrier.');
    const xml = await fetch(signedS3Url(await jorge.request.get(href, { maxRedirects: 0 })));
    expect(xml.status).toBe(200);
    expect(await xml.text()).toContain(carrierUuid);
  });

  const anaContext = await browser.newContext();
  const ana = await anaContext.newPage();
  await test.step('Ana downloads hers from S3 and never sees the one of the carrier', async () => {
    await signInOnAws(ana, 'ana');
    await ana.goto('/cliente/cartera');
    const row = ana.getByTestId(`portfolio-row-${trip}`);
    await expect(row).toContainText(shortCfdiUuid(clientUuid));
    await expect(ana.getByText(shortCfdiUuid(carrierUuid))).toHaveCount(0);
    const hrefOf = async (label: string) => {
      const href = await row.getByRole('link', { name: f.download(label) }).getAttribute('href');
      if (!href) throw new Error(`No link to the ${label}.`);
      return href;
    };
    const pdf = await fetch(
      signedS3Url(await ana.request.get(await hrefOf(f.downloadPdf), { maxRedirects: 0 })),
    );
    expect(pdf.status).toBe(200);
    expect(Buffer.from(await pdf.arrayBuffer()).equals(SAMPLE_PDF.buffer)).toBe(true);
    const xmlHref = await hrefOf(f.downloadXml);
    const xml = await fetch(signedS3Url(await ana.request.get(xmlHref, { maxRedirects: 0 })));
    expect(xml.status).toBe(200);
    expect(await xml.text()).toContain(clientUuid);
    // The same invoice, asked for by the carrier of the trip.
    const invoice = new URL(xmlHref, ana.url()).search;
    const asCarrier = await jorge.request.get(`/transportista/cobranza/factura${invoice}`, {
      maxRedirects: 0,
    });
    expect(asCarrier.status()).toBe(404);
  });
  await jorgeContext.close();
  await anaContext.close();
});
