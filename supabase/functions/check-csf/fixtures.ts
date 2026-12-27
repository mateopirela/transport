// Invented taxpayers and files for the tests of check-csf: no real company,
// person, RFC or idCIF. The pages of the SAT keep the structure of its
// validator (checked on 2026-12-22 with a request without data, and against
// the public parser phpcfdi/csf-scraper).
import encodeQR from 'npm:qr@0.7.2';

export const MORAL = {
  rfc: 'FIN010101AB7',
  idCif: '10000000001',
  name: 'FLETES INVENTADOS DEL ÑANDÚ',
  regime: 'SOCIEDAD ANONIMA DE CAPITAL VARIABLE',
  registered: 'Fletes Inventados del Ñandú, S.A. de C.V.',
};
export const OTHER_RFC = 'OIN020202CD2';

export const validatorUrl = (idCif = MORAL.idCif, rfc = MORAL.rfc) =>
  `https://siat.sat.gob.mx/app/qr/faces/pages/mobile/validadorqr.jsf?D1=10&D2=1&D3=${idCif}_${rfc}`;

const row = (label: string, value: string) =>
  `<tr data-ri="0" role="row"><td role="gridcell"><span style="font-weight: bold;">${label}</span></td>` +
  `<td role="gridcell" style="text-align:left;">${value}</td></tr>`;

export function satPage(
  over: Partial<{ rfc: string; name: string; regime: string; status: string }> = {},
): string {
  const v = { ...MORAL, status: 'ACTIVO', ...over };
  return `<?xml version="1.0" encoding="UTF-8" ?><!DOCTYPE html><html><head><title>Validador QR</title>
<script type="text/javascript">if (1 < 2) { console.log("Nombre:"); }</script></head><body><form>
<ul data-role="listview"><li>El RFC: ${v.rfc}, tiene asociada la siguiente información.</li></ul>
<ul><li><table class="ui-panelgrid"><tbody><tr><td><table><tbody class="ui-datatable-data">
${row('Denominación o Razón\n          Social:', v.name)}
${row('Régimen de capital:', v.regime)}
${row('Fecha de constitución:', '01-01-2001')}
${row('Situación del contribuyente:', v.status)}
</tbody></table></td></tr></tbody></table></li></ul></form></body></html>`;
}

export const SAT_NOT_FOUND =
  '<html><body><span class="ui-messages-info-detail">Al RFC: FIN010101AB7 no se le ha emitido su Cédula de identificación fiscal</span></body></html>';

/** The lines a constancia prints. */
export const printedLines = (
  over: Partial<{ rfc: string; idCif: string; name: string; issued: string }> = {},
): string[] => {
  const v = { ...MORAL, issued: '05 DE ENERO DE 2027', ...over };
  return [
    'CÉDULA DE IDENTIFICACIÓN FISCAL',
    v.rfc,
    'Registro Federal de Contribuyentes',
    v.name,
    `idCIF: ${v.idCif}`,
    'VALIDA TU INFORMACIÓN FISCAL',
    'CONSTANCIA DE SITUACIÓN FISCAL',
    `Lugar y Fecha de Emisión: MONTERREY , NUEVO LEON A ${v.issued}`,
    'Datos de Identificación del Contribuyente:',
    `RFC: ${v.rfc}`,
    `Denominación/Razón Social: ${v.name}`,
    `Régimen Capital: ${v.regime}`,
    'Nombre Comercial:',
    'Estatus en el padrón: ACTIVO',
  ];
};

export interface Gray {
  width: number;
  height: number;
  data: Uint8Array;
}

/** The pixels of a QR, `scale` per module, without a quiet zone. */
export function qrPixels(text: string, scale = 1): Gray {
  // The encoder always adds a border: it is taken off, as in the SAT's PDF.
  const modules = encodeQR(text, 'raw', { border: 1 })
    .slice(1, -1)
    .map((row) => row.slice(1, -1));
  const side = modules.length * scale;
  const data = new Uint8Array(side * side);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const dark = modules[Math.floor(y / scale)]?.[Math.floor(x / scale)];
      data[y * side + x] = dark ? 0 : 255;
    }
  }
  return { width: side, height: side, data };
}

const latin1 = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0) & 0xff);

/** The day of the tests, within 3 months of the date of printedLines. */
export const TODAY = new Date('2027-01-10T18:00:00Z');

/**
 * A PDF with lines of text and gray images on its first page. `before` and
 * `after` are drawn under and over the text; `pages` adds the same page again.
 */
export function pdfFile(
  lines: readonly string[],
  images: readonly Gray[],
  extra: Partial<{ before: string; after: string; pages: number; page: string }> = {},
): Uint8Array<ArrayBuffer> {
  const escape = (line: string) => line.replace(/[\\()]/gu, '\\$&');
  const content =
    `${extra.before ?? ''}\n` +
    lines.map((line, i) => `BT /F 9 Tf 40 ${760 - i * 14} Td (${escape(line)}) Tj ET`).join('\n') +
    images.map((_, i) => `\nq 90 0 0 90 ${40 + i * 120} 60 cm /I${i} Do Q`).join('') +
    `\n${extra.after ?? ''}`;
  const names = images.map((_, i) => `/I${i} ${6 + i} 0 R`).join('');
  const kids = Array.from({ length: extra.pages ?? 1 }, (_, i) => (i === 0 ? 3 : 100 + i));
  const head =
    '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n' +
    `2 0 obj<</Type/Pages/Kids[${kids.map((id) => `${id} 0 R`).join(' ')}]/Count ${kids.length}>>endobj\n` +
    kids
      .map(
        (id) =>
          `${id} 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R${extra.page ?? ''}` +
          `/Resources<</ExtGState<</Faint<</ca 0.05>>>>/Font<</F 5 0 R>>/XObject<<${names}>>>>>>endobj\n`,
      )
      .join('') +
    `4 0 obj<</Length ${content.length}>>stream\n${content}\nendstream endobj\n` +
    '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>endobj\n';
  const parts: Uint8Array[] = [latin1(head)];
  images.forEach(({ width, height, data }, i) => {
    parts.push(
      latin1(
        `${6 + i} 0 obj<</Type/XObject/Subtype/Image/Width ${width}/Height ${height}` +
          `/ColorSpace/DeviceGray/BitsPerComponent 8/Length ${data.length}>>stream\n`,
      ),
      data,
      latin1('\nendstream endobj\n'),
    );
  });
  parts.push(latin1('trailer<</Root 1 0 R>>\n%%EOF'));
  return concat(parts);
}

export function concat(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** A gray PNG of 8 bits; `claimed` lies about the size in the header. */
export async function pngFile(
  image: Gray,
  claimed: { width: number; height: number } = image,
): Promise<Uint8Array<ArrayBuffer>> {
  const { width, height, data } = image;
  const raw = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y++)
    raw.set(data.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  const deflated = new Uint8Array(
    await new Response(
      new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate')),
    ).arrayBuffer(),
  );
  const chunk = (name: string, body: Uint8Array) => {
    const size = new Uint8Array(4);
    new DataView(size.buffer).setUint32(0, body.length);
    // The reader does not look at the checksum.
    return concat([size, latin1(name), body, new Uint8Array(4)]);
  };
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, claimed.width);
  new DataView(header.buffer).setUint32(4, claimed.height);
  header.set([8, 0, 0, 0, 0], 8);
  return concat([
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk('IHDR', header),
    chunk('IDAT', deflated),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

/** A JPEG photo of the QR of validatorUrl(), made once from pngFile (base64). */
export const QR_JPEG = Uint8Array.from(
  atob(
    [
      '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',
      'Pht/yJdj/wBtf/Rr13Nf/9k=',
    ].join(''),
  ),
  (char) => char.charCodeAt(0),
);
