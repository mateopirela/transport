import { normalizeCsfQrUrl } from '@transport/shared';
import encodeQR from 'qr';
import { describe, expect, it } from 'vitest';

import { readQr } from './photo';
import { crop, scanIneQr, scanRegions, type Pixels } from './scan';

const INE_URL = 'https://qr.ine.mx/1234567890/Q12345678901';

/** A white card of `width` × `height` with each QR at its place, `scale` pixels per module. */
function card(
  width: number,
  height: number,
  codes: { text: string; x: number; y: number; scale: number }[],
): Pixels {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (const { text, x, y, scale } of codes) {
    const modules = encodeQR(text, 'raw');
    modules.forEach((row, j) =>
      row.forEach((dark, i) => {
        if (!dark) return;
        for (let dy = 0; dy < scale; dy += 1) {
          for (let dx = 0; dx < scale; dx += 1) {
            const at = ((y + j * scale + dy) * width + x + i * scale + dx) * 4;
            data.fill(0, at, at + 3);
          }
        }
      }),
    );
  }
  return { width, height, data };
}

/** Like the encrypted QRs of the back: dense, and nothing to do with ine.mx. */
const encrypted = (seed: string) => seed.repeat(60).slice(0, 400);

describe('scanRegions', () => {
  it('starts with the whole image and stays inside it', () => {
    const regions = scanRegions(1000, 630);
    expect(regions[0]).toEqual({ x: 0, y: 0, width: 1000, height: 630 });
    for (const { x, y, width, height } of regions) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(x + width).toBeLessThanOrEqual(1000);
      expect(y + height).toBeLessThanOrEqual(630);
    }
  });

  it('crops the pixels of a region', () => {
    const image: Pixels = {
      width: 2,
      height: 2,
      data: new Uint8ClampedArray([1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4]),
    };
    expect([...crop(image, { x: 1, y: 0, width: 1, height: 2 }).data]).toEqual([
      2, 2, 2, 2, 4, 4, 4, 4,
    ]);
  });
});

describe('scanIneQr', () => {
  it('reads a photo of the small QR alone', async () => {
    const image = card(500, 400, [{ text: INE_URL, x: 120, y: 80, scale: 6 }]);
    expect(await scanIneQr(image, readQr)).toEqual({ status: 'found', url: INE_URL });
  });

  it('finds the small one next to the two big ones', async () => {
    const image = card(1600, 1000, [
      { text: encrypted('k9Z!x'), x: 60, y: 80, scale: 5 },
      { text: encrypted('Pq#7m'), x: 620, y: 80, scale: 5 },
      { text: INE_URL, x: 1300, y: 640, scale: 4 },
    ]);
    expect(await scanIneQr(image, readQr)).toEqual({ status: 'found', url: INE_URL });
  });

  it('says when the QR is something else, also when it only looks like the INE', async () => {
    const image = card(500, 400, [{ text: 'https://ine.mx.evil.test/', x: 100, y: 60, scale: 6 }]);
    expect(await scanIneQr(image, readQr)).toEqual({ status: 'not_ine' });
  });

  it('says when there is none', async () => {
    expect(await scanIneQr(card(400, 300, []), readQr)).toEqual({ status: 'not_found' });
  });

  it('reads the QR of a constancia with its own check (X1)', async () => {
    const sat =
      'https://siat.sat.gob.mx/app/qr/faces/pages/mobile/validadorqr.jsf?D1=10&D2=1&D3=12345678901_SAT970701NN3';
    const image = card(700, 500, [{ text: sat, x: 80, y: 60, scale: 5 }]);
    expect(await scanIneQr(image, readQr, undefined, normalizeCsfQrUrl)).toEqual({
      status: 'found',
      url: sat,
    });
    // The INE's QR is not the SAT's.
    const ine = card(500, 400, [{ text: INE_URL, x: 120, y: 80, scale: 6 }]);
    expect(await scanIneQr(ine, readQr, undefined, normalizeCsfQrUrl)).toEqual({
      status: 'not_ine',
    });
  });
});
