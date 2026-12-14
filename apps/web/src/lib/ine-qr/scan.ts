// Finding the small QR of the INE in a photo of its back (W3, D16-E4). Pure,
// over RGBA pixels, so it is tested without a browser. The back has three
// QRs: two big ones only the INE's apps read, and the small one that opens a
// page of ine.mx. The decoder returns one QR per image, so the whole photo is
// tried first and then its parts, until one holds the page of the INE. The
// constancia's QR (X1) is read the same way, with its own `normalize`.
import { normalizeIneQrUrl } from '@transport/shared';

export interface Pixels {
  width: number;
  height: number;
  /** RGBA, four bytes per pixel. */
  data: Uint8ClampedArray;
}

export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Reads the QR of an image, or null without one. */
export type QrReader = (image: Pixels) => string | null;

export type IneQrScan = { status: 'found'; url: string } | { status: 'not_ine' | 'not_found' };

/** `count` overlapping windows of `size` (a fraction) along a side of `length` pixels. */
function windows(length: number, size: number, count: number): { start: number; size: number }[] {
  const pixels = Math.round(length * size);
  const last = length - pixels;
  return Array.from({ length: count }, (_, i) => ({
    start: Math.round((last * i) / (count - 1)),
    size: pixels,
  }));
}

/** The whole image and then smaller and smaller parts of it, each overlapping the next. */
export function scanRegions(width: number, height: number): Region[] {
  const grid = (size: number, count: number) =>
    windows(height, size, count).flatMap((row) =>
      windows(width, size, count).map((column) => ({
        x: column.start,
        y: row.start,
        width: column.size,
        height: row.size,
      })),
    );
  return [{ x: 0, y: 0, width, height }, ...grid(0.6, 2), ...grid(0.4, 4), ...grid(0.25, 7)];
}

/** The pixels of one region. */
export function crop(image: Pixels, region: Region): Pixels {
  const { x, y, width, height } = region;
  if (width === image.width && height === image.height) return image;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row += 1) {
    const from = ((y + row) * image.width + x) * 4;
    data.set(image.data.subarray(from, from + width * 4), row * width * 4);
  }
  return { width, height, data };
}

/**
 * The page of the INE in a photo: `not_ine` when the only QRs read hold
 * something else. `pause` lets the page breathe between two regions;
 * `normalize` says which address counts (the INE's by default, the SAT's for
 * a constancia).
 */
export async function scanIneQr(
  image: Pixels,
  read: QrReader,
  pause: () => Promise<void> = () => Promise.resolve(),
  normalize: (text: string) => string | null = normalizeIneQrUrl,
): Promise<IneQrScan> {
  let other = false;
  for (const region of scanRegions(image.width, image.height)) {
    const text = read(crop(image, region));
    if (text !== null) {
      const url = normalize(text);
      if (url) return { status: 'found', url };
      other = true;
    }
    await pause();
  }
  return { status: other ? 'not_ine' : 'not_found' };
}
