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
  assert.equal(content.doubtful, false);
  assert.deepEqual(content.qrs, [validatorUrl()]);
  assert.deepEqual(pdf, before, 'the bytes of the caller are not taken');
  assert.deepEqual(readPrintedCsf(content.text), {
    rfcs: [MORAL.rfc],
    idCifs: [MORAL.idCif],
    issuedOn: '2027-01-05',
    regime: MORAL.regime,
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
  assert.deepEqual(await readFile(png, 'png'), {
    qrs: [validatorUrl()],
    text: '',
    doubtful: false,
  });
});

Deno.test('a JPEG gives its QR and no text', async () => {
  assert.deepEqual(await readFile(QR_JPEG, 'jpeg'), {
    qrs: [validatorUrl()],
    text: '',
    doubtful: false,
  });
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

Deno.test('a long and narrow image is not made bigger than the limit', async () => {
  const image = { width: 21, height: 420_000, data: new Uint8Array(21 * 420_000).fill(255) };
  const before = Deno.memoryUsage().external;
  assert.deepEqual((await readFile(await pngFile(image), 'png')).qrs, []);
  // 8 times each side would be more than 2 GB.
  assert.ok(Deno.memoryUsage().external - before < 400_000_000);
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

const white = '1 1 1 rg';
const CASES: [string, NonNullable<Parameters<typeof pdfFile>[2]>][] = [
  ['invisible text', { before: 'BT 3 Tr ET' }],
  ['only the outline of the text', { before: 'BT 1 Tr ET' }],
  ['a white outline over the text', { before: '1 1 1 RG 5 w BT 2 Tr ET' }],
  ['white text on white', { before: white }],
  ['almost white text', { before: '0.9 0.9 0.9 rg' }],
  ['transparent text', { before: '/Faint gs' }],
  ['black text on a black band', { before: '0 0 400 800 re f' }],
  ['text of one point', { before: '0.1 0 0 0.1 0 0 cm' }],
  ['text outside the page', { before: '1 0 0 1 2000 0 cm' }],
  ['text outside its clip', { before: '0 0 10 10 re W n' }],
  ['a shape over the text', { after: `${white} 30 500 400 280 re f` }],
  ['a translucent shape over the text', { after: '30 500 400 280 re b' }],
  ['a thick line over the text', { after: `300 w 40 600 m 400 600 l S` }],
  ['an image over the text', { after: 'q 500 0 0 300 30 480 cm /I0 Do Q' }],
  ['a shape over the QR', { after: `${white} 30 50 120 120 re f` }],
  ['a layer that can be off', { before: '/OC /Hidden BDC', after: 'EMC' }],
  [
    'a note over the page',
    {
      page: '/Annots[<</Type/Annot/Subtype/FreeText/Rect[30 500 400 780]/Contents(x)/DA(/F 9 Tf)>>]',
    },
  ],
  ['more pages than are read', { pages: 5 }],
];
for (const [name, extra] of CASES) {
  Deno.test(`doubtful: ${name}`, async () => {
    const pdf = pdfFile(printedLines(), [qrPixels(validatorUrl(), 3)], extra);
    assert.equal((await readFile(pdf, 'pdf')).doubtful, true);
  });
}

Deno.test('doubtful: a QR outside the page or too small to scan', async () => {
  for (const at of ['1 0 0 1 900 0', '0.1 0 0 0.1 0 0']) {
    const pdf = pdfFile([], [qrPixels(validatorUrl(), 3)], { before: `${at} cm` });
    const { qrs, doubtful } = await readFile(pdf, 'pdf');
    assert.deepEqual([qrs, doubtful], [[validatorUrl()], true]);
  }
});

Deno.test('the usual drawing of a form is not doubtful', async () => {
  const pdf = pdfFile(printedLines(), [qrPixels(validatorUrl(), 3)], {
    before: 'q 0.85 0.85 0.85 rg 30 500 400 280 re f Q',
    after: '0.5 w 30 500 400 280 re S 30 640 m 430 640 l S',
    page: '/Annots[<</Type/Annot/Subtype/Link/Rect[30 500 400 780]/A<</S/URI/URI(https://sat.gob.mx)>>>>]',
    pages: 3,
  });
  assert.equal((await readFile(pdf, 'pdf')).doubtful, false);
});
