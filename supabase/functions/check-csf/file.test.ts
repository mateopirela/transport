// deno test supabase/functions/check-csf — reading the stored file (M3), with
// files made here (fixtures.ts): the real PDF.js and QR decoder, no network.
import assert from 'node:assert/strict';

import { readPrintedCsf } from '../../../packages/shared/src/csf-check.ts';
import { fileKind, MAX_PIXELS, readFile } from './file.ts';
import {
  concat,
  MORAL,
  OTHER_RFC,
  pdfFile,
  pngFile,
  printedLines,
  QR_JPEG,
  qrPixels,
  validatorUrl,
} from './fixtures.ts';

Deno.test('the type of a file comes from its first bytes', () => {
  assert.equal(fileKind(pdfFile([], [])), 'pdf');
  assert.equal(fileKind(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0)), 'jpeg');
  assert.equal(fileKind(new TextEncoder().encode('<html>%PDF-1.4')), null);
  assert.equal(fileKind(new Uint8Array(0)), null);
});

Deno.test('a PDF gives its QR, one pixel per module and without margin, and its text', async () => {
  const pdf = pdfFile(printedLines(), [qrPixels(validatorUrl())]);
  const before = pdf.slice();
  const content = await readFile(pdf, 'pdf');
  assert.deepEqual(content.qrs, [validatorUrl()]);
  assert.deepEqual(pdf, before, 'the bytes of the caller are not taken');
  assert.deepEqual(readPrintedCsf(content.text), {
    rfcs: [MORAL.rfc],
    idCifs: [MORAL.idCif],
    moral: MORAL.name,
    fisica: null,
  });
});

Deno.test('every QR of the page is read, without repeats', async () => {
  const other = validatorUrl(MORAL.idCif, OTHER_RFC);
  const images = [validatorUrl(), other, validatorUrl()].map((text) => qrPixels(text, 4));
  const { qrs } = await readFile(pdfFile([], images), 'pdf');
  assert.deepEqual(qrs.sort(), [validatorUrl(), other].sort());
});

Deno.test('a PNG gives its QR and no text', async () => {
  const png = await pngFile(qrPixels(validatorUrl(), 5));
  assert.deepEqual(await readFile(png, 'png'), { qrs: [validatorUrl()], text: '' });
});

Deno.test('a JPEG gives its QR and no text', async () => {
  assert.deepEqual(await readFile(QR_JPEG, 'jpeg'), { qrs: [validatorUrl()], text: '' });
});

Deno.test('a PNG that inflates to more or less than its header says is refused', async () => {
  const image = qrPixels(validatorUrl(), 5);
  await assert.rejects(readFile(await pngFile(image, { width: 30, height: 30 }), 'png'));
  await assert.rejects(readFile(await pngFile(image, { width: 900, height: 900 }), 'png'));
});

Deno.test('an image over the limit of pixels is not decoded', async () => {
  const image = qrPixels(validatorUrl(), 5);
  await assert.rejects(readFile(await pngFile(image, { width: MAX_PIXELS, height: 2 }), 'png'));
  // The same in a PDF: the size it declares is what counts.
  const { qrs } = await readFile(pdfFile([], [{ ...image, width: 50_000, height: 50_000 }]), 'pdf');
  assert.deepEqual(qrs, []);
});

Deno.test('what is not what it says fails without hanging', async () => {
  const garbage = concat([new TextEncoder().encode('%PDF-1.7\n'), new Uint8Array(5000).fill(7)]);
  await assert.rejects(readFile(garbage, 'pdf'));
  await assert.rejects(readFile(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 0), 'jpeg'));
  await assert.rejects(readFile(Uint8Array.of(0x89, 0x50, 0x4e, 0x47), 'png'));
});

Deno.test('a PDF past its deadline stops', async () => {
  await assert.rejects(readFile(pdfFile(printedLines(), []), 'pdf', -1), /deadline/u);
});
