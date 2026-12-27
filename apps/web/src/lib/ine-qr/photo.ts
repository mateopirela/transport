// Reads the QR of the INE from a photo, all in the browser: the image never
// leaves it (W3, D16-E4). Postgres checks the address again (attach_ine_qr).
import { normalizeDocumentQrUrl, type DocumentQrKind } from '@transport/shared';
import decodeQR from 'qr/decode.js';

import { scanIneQr, type IneQrScan, type Pixels } from './scan';

/** Longest side the photo is read at: enough for the small QR, light for a phone. */
const MAX_SIDE = 3000;
/** Milliseconds the decoder may spend retrying on each part of the photo. */
const TIME_PER_REGION_MS = 60;

export function readQr(image: Pixels): string | null {
  try {
    return decodeQR(image, { format: 'RGBA', timeLimit: TIME_PER_REGION_MS });
  } catch {
    // The decoder throws when there is no QR.
    return null;
  }
}

/** The pixels of an image file, or null when the browser cannot open it. */
async function pixelsOf(file: File): Promise<Pixels | null> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return null;
  }
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
}

/** What a photo of the back of the INE (or of the constancia's QR, X1) holds. */
export async function readIneQrPhoto(
  file: File,
  kind: DocumentQrKind = 'ine',
): Promise<IneQrScan | { status: 'invalid_image' }> {
  const image = await pixelsOf(file);
  if (!image) return { status: 'invalid_image' };
  return scanIneQr(
    image,
    readQr,
    () => new Promise((resolve) => setTimeout(resolve, 0)),
    (text) => normalizeDocumentQrUrl(kind, text),
  );
}
