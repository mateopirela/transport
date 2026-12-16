import { mapColors } from '@/lib/map-colors';

const WIDTH = 30;
const HEIGHT = 40;
const DROP = 'M15 38C15 38 27 23.5 27 14.5A12 12 0 0 0 3 14.5C3 23.5 15 38 15 38Z';

/**
 * The pin of a place, for a marker of MapLibre: a solid colour with a light
 * edge and a dark one, over a map that is always light.
 *
 * It is a canvas on purpose. Chrome's automatic dark mode repaints SVGs,
 * images and backgrounds but not a canvas, so MapLibre's own pin turned white
 * on the light map (X13), even with `color-scheme: only light`.
 */
export function pinCanvas(highlight: boolean): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const scale = Math.max(1, window.devicePixelRatio || 1);
  canvas.width = WIDTH * scale;
  canvas.height = HEIGHT * scale;
  canvas.style.width = `${WIDTH}px`;
  canvas.style.height = `${HEIGHT}px`;
  canvas.setAttribute('role', 'img');
  const ink = canvas.getContext('2d');
  if (!ink) return canvas;
  ink.scale(scale, scale);
  const drop = new Path2D(DROP);
  ink.strokeStyle = mapColors.trail;
  ink.lineWidth = 4;
  ink.stroke(drop);
  ink.fillStyle = highlight ? mapColors.pin : mapColors.trail;
  ink.fill(drop);
  ink.strokeStyle = mapColors.halo;
  ink.lineWidth = 2;
  ink.stroke(drop);
  ink.fillStyle = mapColors.halo;
  ink.beginPath();
  ink.arc(15, 14.5, 4.5, 0, 2 * Math.PI);
  ink.fill();
  return canvas;
}
