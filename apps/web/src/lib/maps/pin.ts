import { mapColors } from '@/lib/map-colors';

const WIDTH = 30;
const HEIGHT = 40;

/**
 * The pin of a place as an SVG: a solid colour with a light edge and a dark
 * one around it, so one of the two always stands out from the map.
 */
export function pinSvg(highlight: boolean): string {
  const fill = highlight ? mapColors.pin : mapColors.trail;
  const drop = 'M15 38C15 38 27 23.5 27 14.5A12 12 0 0 0 3 14.5C3 23.5 15 38 15 38Z';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">` +
    `<path d="${drop}" fill="none" stroke="${mapColors.trail}" stroke-width="4"/>` +
    `<path d="${drop}" fill="${fill}" stroke="${mapColors.halo}" stroke-width="2"/>` +
    `<circle cx="15" cy="14.5" r="4.5" fill="${mapColors.halo}"/></svg>`
  );
}

/**
 * The same as an image. The map is always light, but a browser or an
 * extension that darkens pages repaints inline SVGs, and the pin of MapLibre
 * turned white on it (X13); images are left as they are.
 */
export function pinImage(highlight: boolean): HTMLImageElement {
  const image = document.createElement('img');
  image.src = `data:image/svg+xml,${encodeURIComponent(pinSvg(highlight))}`;
  image.width = WIDTH;
  image.height = HEIGHT;
  image.alt = '';
  return image;
}
