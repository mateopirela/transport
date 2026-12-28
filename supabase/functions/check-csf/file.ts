// Reads the stored constancia (M3): the QRs of its first pages and, in a PDF,
// its text. The file is whatever somebody uploaded, so everything is bounded:
//   * bytes (MAX_FILE_BYTES, before it gets here), pages, images and pixels;
//   * its type comes from its first bytes, not from what the uploader said;
//   * PDF.js runs without scripts, fonts or external resources, and never
//     fetches anything: it gets the bytes, not an address;
//   * time: a deadline between steps. A step that never ends or takes too much
//     memory is cut by the limits of the Edge runtime (CPU and memory of the
//     worker); the claim in Postgres then counts as an attempt, and after the
//     second one the file is left to the reviewers (claim_csf_check_service).
import decodeQR from 'npm:qr@0.7.2/decode.js';
import { extractImages, getDocumentProxy, getResolvedPDFJS } from 'npm:unpdf@3.1.0';
import { mayHideText, type OperatorList } from './visible.ts';

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
/** The constancia has 2 to 4 pages; the QR and the data are on the first. */
export const MAX_PAGES = 4;
const MAX_DOCUMENT_PAGES = 20;
const MAX_IMAGES_PER_PAGE = 20;
/** Pixels of one image: a letter page scanned at 300 dpi (8.4 MP). */
export const MAX_PIXELS = 9_000_000;
const MAX_TEXT_CHARS = 100_000;
const DEADLINE_MS = 20_000;
/** Milliseconds the QR decoder may spend on one image. */
const QR_TIME_MS = 300;
const MAX_QRS = 10;
/** Points: a smaller QR on the page is not one to scan. */
const MIN_QR_SIDE = 30;

export type FileKind = 'pdf' | 'jpeg' | 'png';

export interface FileContent {
  /** The texts of the QRs found, without repeats. */
  qrs: string[];
  /** The text of a PDF; empty when it is an image or a scan. */
  text: string;
  /** What a person sees may not be what was read: hidden text, notes, more pages (visible.ts). */
  doubtful: boolean;
}

const startsWith = (bytes: Uint8Array, signature: readonly number[]) =>
  signature.every((byte, i) => bytes[i] === byte);

/** What the file is, by its first bytes; null for anything that is not read (HEIC, WebP…). */
export function fileKind(bytes: Uint8Array): FileKind | null {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'pdf';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  return null;
}

interface Pixels {
  data: Uint8Array;
  width: number;
  height: number;
}

/**
 * The image over white with a margin, and bigger when it is tiny (never past
 * MAX_PIXELS, however long and narrow it is): in a PDF the
 * QR may be one pixel per module, without the quiet zone a decoder needs.
 */
function framed({ data, width, height }: Pixels): Pixels {
  const room = Math.floor(Math.sqrt(MAX_PIXELS / (width * height)));
  const scale = Math.max(1, Math.min(8, Math.ceil(240 / Math.min(width, height)), room));
  const margin = 8 * scale;
  const outWidth = width * scale + margin * 2;
  const outHeight = height * scale + margin * 2;
  const out = new Uint8Array(outWidth * outHeight * 4).fill(255);
  for (let y = 0; y < height * scale; y++) {
    const from = Math.floor(y / scale) * width;
    let to = ((y + margin) * outWidth + margin) * 4;
    for (let x = 0; x < width * scale; x++, to += 4) {
      const at = (from + Math.floor(x / scale)) * 4;
      const alpha = (data[at + 3] ?? 255) / 255;
      for (let c = 0; c < 3; c++) out[to + c] = (data[at + c] ?? 255) * alpha + 255 * (1 - alpha);
    }
  }
  return { data: out, width: outWidth, height: outHeight };
}

function readQr(image: Pixels): string | null {
  const { width, height } = image;
  if (width < 21 || height < 21 || width * height > MAX_PIXELS) return null;
  try {
    return decodeQR(framed(image), { format: 'RGBA', timeLimit: QR_TIME_MS });
  } catch {
    // The decoder throws when there is no QR.
    return null;
  }
}

/** The size of a JPEG and its number of colors, from its frame header. */
function jpegFrame(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // SOF0 to SOF15, without DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return {
        height: view.getUint16(at + 5),
        width: view.getUint16(at + 7),
        colors: bytes[at + 9],
      };
    }
    at += 2 + view.getUint16(at + 2);
  }
  return null;
}

/** A PDF of one page with the JPEG, so the same decoder and limits read both. */
function jpegAsPdf(bytes: Uint8Array): Uint8Array | null {
  const frame = jpegFrame(bytes);
  if (!frame || (frame.colors !== 1 && frame.colors !== 3)) return null;
  const { width, height } = frame;
  if (width * height === 0 || width * height > MAX_PIXELS) return null;
  const encoder = new TextEncoder();
  const draw = 'q 100 0 0 100 0 0 cm /I Do Q';
  const color = frame.colors === 1 ? 'DeviceGray' : 'DeviceRGB';
  const parts = [
    encoder.encode(
      '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n' +
        '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
        '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 100 100]/Contents 4 0 R' +
        '/Resources<</XObject<</I 5 0 R>>>>>>endobj\n' +
        `4 0 obj<</Length ${draw.length}>>stream\n${draw}\nendstream endobj\n` +
        `5 0 obj<</Type/XObject/Subtype/Image/Width ${width}/Height ${height}` +
        `/ColorSpace/${color}/BitsPerComponent 8/Filter/DCTDecode/Length ${bytes.length}>>stream\n`,
    ),
    bytes,
    encoder.encode('\nendstream endobj\ntrailer<</Root 1 0 R>>\n%%EOF'),
  ];
  const pdf = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    pdf.set(part, at);
    at += part.length;
  }
  return pdf;
}

/** Inflates to exactly `size` bytes; null when there are fewer or more (a bomb stops there). */
async function inflate(
  chunks: Uint8Array<ArrayBuffer>[],
  size: number,
): Promise<Uint8Array | null> {
  const out = new Uint8Array(size);
  let at = 0;
  const stream = new Blob(chunks).stream().pipeThrough(new DecompressionStream('deflate'));
  for await (const chunk of stream) {
    if (at + chunk.length > size) return null;
    out.set(chunk, at);
    at += chunk.length;
  }
  return at === size ? out : null;
}

/** The pixels of a PNG of 8 bits per channel, not interlaced (a screenshot); null for the rest. */
async function pngPixels(bytes: Uint8Array): Promise<Pixels | null> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 33) return null;
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const type = bytes[25] ?? -1;
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (!channels || bytes[24] !== 8 || bytes[28] !== 0) return null;
  if (width * height === 0 || width * height > MAX_PIXELS) return null;

  const idat: Uint8Array<ArrayBuffer>[] = [];
  let palette = new Uint8Array(0);
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = view.getUint32(at);
    const name = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (at + 12 + length > bytes.length) return null;
    const body = bytes.slice(at + 8, at + 8 + length);
    if (name === 'IDAT') idat.push(body);
    if (name === 'PLTE') palette = body;
    if (name === 'IEND') break;
    at += 12 + length;
  }
  const stride = width * channels;
  const raw = await inflate(idat, (stride + 1) * height);
  if (!raw) return null;

  const out = new Uint8Array(width * height * 4);
  let previous = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1);
    const filter = raw[start] ?? 0;
    if (filter > 4) return null;
    const row = raw.slice(start + 1, start + 1 + stride);
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? (row[i - channels] ?? 0) : 0;
      const up = previous[i] ?? 0;
      const corner = i >= channels ? (previous[i - channels] ?? 0) : 0;
      let add = 0;
      if (filter === 1) add = left;
      else if (filter === 2) add = up;
      else if (filter === 3) add = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - corner;
        const [a, b, c] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)];
        add = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      row[i] = (row[i] ?? 0) + add;
    }
    for (let x = 0; x < width; x++) {
      const from = x * channels;
      const to = (y * width + x) * 4;
      const value = row[from] ?? 0;
      if (type === 3) {
        for (let c = 0; c < 3; c++) out[to + c] = palette[value * 3 + c] ?? 255;
      } else if (channels >= 3) {
        for (let c = 0; c < 3; c++) out[to + c] = row[from + c] ?? 0;
      } else {
        out.fill(value, to, to + 3);
      }
      out[to + 3] = type === 6 ? (row[from + 3] ?? 255) : type === 4 ? (row[from + 1] ?? 255) : 255;
    }
    previous = row;
  }
  return { data: out, width, height };
}

async function readPdf(bytes: Uint8Array, deadline: number): Promise<FileContent> {
  // PDF.js takes the buffer over: it gets a copy.
  const pdf = await getDocumentProxy(bytes.slice(), {
    maxImageSize: MAX_PIXELS,
    disableFontFace: true,
    useSystemFonts: false,
    enableXfa: false,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    stopAtErrors: false,
    verbosity: 0,
  });
  try {
    if (pdf.numPages > MAX_DOCUMENT_PAGES) throw new Error('too many pages');
    const qrs = new Set<string>();
    let text = '';
    let doubtful = pdf.numPages > MAX_PAGES;
    const { OPS } = await getResolvedPDFJS();
    for (let number = 1; number <= Math.min(pdf.numPages, MAX_PAGES); number++) {
      if (Date.now() > deadline) throw new Error('deadline');
      const page = await pdf.getPage(number);
      const content = await page.getTextContent();
      for (const item of content.items) {
        if (!('str' in item) || text.length >= MAX_TEXT_CHARS) continue;
        text += item.hasEOL ? `${item.str}\n` : item.str;
      }
      text += '\n';
      const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = page.view;
      if (!doubtful) {
        const notes = await page.getAnnotations();
        doubtful =
          notes.some((note: { subtype?: string }) => note.subtype !== 'Link') ||
          mayHideText((await page.getOperatorList()) as OperatorList, OPS, [x0, y0, x1, y1]);
      }
      const images = await extractImages(pdf, number);
      for (const image of images.slice(0, MAX_IMAGES_PER_PAGE)) {
        if (Date.now() > deadline) throw new Error('deadline');
        const qr = readQr(image);
        if (qr && qrs.size < MAX_QRS) qrs.add(qr);
        const { x, y, width, height } = image.bounds;
        const onPage = x >= x0 && y >= y0 && x + width <= x1 && y + height <= y1;
        if (qr && (!onPage || Math.min(width, height) < MIN_QR_SIDE)) doubtful = true;
      }
      page.cleanup();
    }
    return { qrs: [...qrs], text: text.slice(0, MAX_TEXT_CHARS), doubtful };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

/** The QRs and the text of the file. Throws when it cannot be read. */
export async function readFile(
  bytes: Uint8Array,
  kind: FileKind,
  deadlineMs = DEADLINE_MS,
): Promise<FileContent> {
  const deadline = Date.now() + deadlineMs;
  if (kind === 'pdf') return await readPdf(bytes, deadline);
  if (kind === 'jpeg') {
    const pdf = jpegAsPdf(bytes);
    if (!pdf) throw new Error('unsupported jpeg');
    return { qrs: (await readPdf(pdf, deadline)).qrs, text: '', doubtful: false };
  }
  const pixels = await pngPixels(bytes);
  if (!pixels) throw new Error('unsupported png');
  const qr = readQr(pixels);
  return { qrs: qr ? [qr] : [], text: '', doubtful: false };
}
