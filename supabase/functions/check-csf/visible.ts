// Whether a person who opens the page sees the text that is read from it. The
// reader takes the text of a PDF as data; a forged file could hide a genuine
// text and draw another one on top. This walks what the page paints and looks
// for the ways to hide text: invisible mode, transparent, the color of its
// background, tiny, outside the page or its clip, and covered later by an
// image or a shape.
//
// It is a filter, not a proof. A font whose glyphs do not match their letters,
// or a text next to a drawing that contradicts it, are only told apart by
// looking at the page (docs/seguridad.md). When in doubt it says that the text
// may be hidden: the document then waits for a person.

type Matrix = readonly [number, number, number, number, number, number];
type Box = readonly [x0: number, y0: number, x1: number, y1: number];
/** Red, green and blue; null for a pattern, a gradient or an image. */
type Color = readonly [number, number, number] | null;

export interface OperatorList {
  fnArray: readonly number[];
  argsArray: readonly unknown[];
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const EVERYWHERE: Box = [-Infinity, -Infinity, Infinity, Infinity];
/** Points. The smallest print of a constancia is its digital seal, about 5. */
const MIN_TEXT_SIZE = 3;
/** The least difference in one channel that a person reads. */
const MIN_CONTRAST = 60;
const MIN_ALPHA = 0.5;
/** What is painted over a text may be translucent, and several times. */
const COVER_ALPHA = 0.1;
const THICK_LINE = 5;
const MAX_POINTS = 20_000;
const MAX_WORK = 20_000_000;

const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
const at = (m: Matrix, x: number, y: number) =>
  [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]] as const;
const inside = (box: Box, x: number, y: number) =>
  x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];

function boxOf(m: Matrix, [x0, y0, x1, y1]: Box): Box {
  const corners = [at(m, x0, y0), at(m, x1, y0), at(m, x0, y1), at(m, x1, y1)];
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
const intersect = (a: Box, b: Box): Box => [
  Math.max(a[0], b[0]),
  Math.max(a[1], b[1]),
  Math.min(a[2], b[2]),
  Math.min(a[3], b[3]),
];

const numbers = (value: unknown): number[] =>
  value && typeof value === 'object' ? Object.values(value).map(Number) : [];

function matrixOf(value: unknown): Matrix | null {
  const n = numbers(value);
  return n.length === 6 && n.every(Number.isFinite) ? (n as unknown as Matrix) : null;
}

function colorOf(value: unknown): Color {
  const hex = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/iu.exec(String(value));
  return hex
    ? [parseInt(hex[1] ?? '', 16), parseInt(hex[2] ?? '', 16), parseInt(hex[3] ?? '', 16)]
    : null;
}
const readable = (text: Color, background: Color) =>
  text !== null &&
  background !== null &&
  text.some((channel, i) => Math.abs(channel - (background[i] ?? 0)) >= MIN_CONTRAST);

interface State {
  ctm: Matrix;
  clip: Box;
  color: Color;
  stroke: Color;
  alpha: number;
  masked: boolean;
  lineWidth: number;
  mode: number;
  size: number;
  leading: number;
  charSpacing: number;
  wordSpacing: number;
  scale: number;
  rise: number;
}

interface Glyph {
  unicode?: string;
  width?: number;
  isSpace?: boolean;
}

/** `true` when some text of the page may not be what a person sees. `view` is the page's box. */
export function mayHideText(
  list: OperatorList,
  ops: Readonly<Record<string, number>>,
  view: Box,
): boolean {
  const fills = new Set(
    ['fill', 'eoFill', 'fillStroke', 'eoFillStroke', 'closeFillStroke', 'closeEOFillStroke'].map(
      (name) => ops[name],
    ),
  );
  const strokes = new Set([ops.stroke, ops.closeStroke]);
  const images = new Set(
    Object.keys(ops)
      .filter((name) => name.startsWith('paint') && !name.startsWith('paintFormXObject'))
      .map((name) => ops[name]),
  );

  let state: State = {
    ctm: IDENTITY,
    clip: EVERYWHERE,
    color: [0, 0, 0],
    stroke: [0, 0, 0],
    alpha: 1,
    masked: false,
    lineWidth: 1,
    mode: 0,
    size: 0,
    leading: 0,
    charSpacing: 0,
    wordSpacing: 0,
    scale: 1,
    rise: 0,
  };
  const stack: State[] = [];
  let line = IDENTITY;
  let text = IDENTITY;
  let clipNext = false;
  /** Points of the text and the images shown so far, and what was painted, in order. */
  const points: (readonly [number, number])[] = [];
  const painted: { box: Box; color: Color }[] = [];
  let work = 0;

  /** A shape over text that is already there hides it. */
  const paint = (shape: Box, color: Color): boolean => {
    const box = intersect(shape, state.clip);
    if (box[0] >= box[2] || box[1] >= box[3]) return false;
    painted.push({ box, color });
    work += points.length;
    return work > MAX_WORK || points.some(([x, y]) => inside(box, x, y));
  };

  const pointHidden = (x: number, y: number): boolean => {
    if (!inside(view, x, y) || !inside(state.clip, x, y)) return true;
    work += painted.length;
    let background: Color = [255, 255, 255];
    for (const { box, color } of painted) if (inside(box, x, y)) background = color;
    // 0 fills the letters; 2 also draws their outline, which may cover them.
    // The other modes (only the outline, invisible, clip) are not of a constancia.
    return (
      work > MAX_WORK ||
      (state.mode !== 0 && state.mode !== 2) ||
      !readable(state.color, background) ||
      (state.mode === 2 && !readable(state.stroke, background))
    );
  };

  /** Shows a text, moves after it, and says whether part of it is not seen. */
  const show = (items: unknown): boolean => {
    const { size, scale, rise } = state;
    let hidden = false;
    for (const item of Array.isArray(items) ? (items as unknown[]) : []) {
      let advance: number;
      if (typeof item === 'number') {
        advance = (-item / 1000) * size * scale;
      } else {
        const glyph = (item ?? {}) as Glyph;
        const width = ((glyph.width ?? 0) / 1000) * size;
        const blank = glyph.isSpace === true || !glyph.unicode?.trim();
        advance = (width + state.charSpacing + (blank ? state.wordSpacing : 0)) * scale;
        if (!blank && !hidden) {
          const matrix = multiply(state.ctm, text);
          const [x, y] = at(matrix, (width * scale) / 2, size * 0.3 + rise);
          const height = Math.hypot(matrix[2], matrix[3]) * Math.abs(size);
          const breadth = Math.hypot(matrix[0], matrix[1]) * Math.abs(size * scale);
          hidden =
            state.masked ||
            state.alpha < MIN_ALPHA ||
            Math.min(height, breadth) < MIN_TEXT_SIZE ||
            points.length >= MAX_POINTS ||
            pointHidden(x, y);
          points.push([x, y]);
        }
      }
      text = multiply(text, [1, 0, 0, 1, advance, 0]);
    }
    return hidden;
  };
  const move = (x: number, y: number) => {
    line = multiply(line, [1, 0, 0, 1, x, y]);
    text = line;
  };

  for (let i = 0; i < list.fnArray.length; i++) {
    const fn = list.fnArray[i];
    const args = (list.argsArray[i] ?? []) as readonly unknown[];
    const value = Number(args[0]);
    if (fn === undefined) continue;
    if (fn === ops.save) stack.push(state);
    else if (fn === ops.restore || fn === ops.paintFormXObjectEnd) state = stack.pop() ?? state;
    else if (fn === ops.transform) {
      const matrix = matrixOf(args);
      if (!matrix) return true;
      state = { ...state, ctm: multiply(state.ctm, matrix) };
    } else if (fn === ops.paintFormXObjectBegin) {
      stack.push(state);
      const ctm = multiply(state.ctm, matrixOf(args[0]) ?? IDENTITY);
      const box = numbers(args[1]);
      const clip = box.length === 4 ? boxOf(ctm, box as unknown as Box) : EVERYWHERE;
      state = { ...state, ctm, clip: intersect(state.clip, clip) };
    } else if (fn === ops.beginAnnotation || fn === ops.setFillColorN) {
      if (fn === ops.beginAnnotation) return true;
      state = { ...state, color: null };
    } else if (fn === ops.beginMarkedContentProps && args[0] === 'OC') return true;
    else if (fn === ops.setFillRGBColor) state = { ...state, color: colorOf(args[0]) };
    else if (fn === ops.setStrokeRGBColor) state = { ...state, stroke: colorOf(args[0]) };
    else if (fn === ops.setStrokeColorN) state = { ...state, stroke: null };
    else if (fn === ops.setFillTransparent) state = { ...state, alpha: 0 };
    else if (fn === ops.setLineWidth) state = { ...state, lineWidth: value };
    else if (fn === ops.setGState) {
      for (const pair of (args[0] ?? []) as readonly (readonly [string, unknown])[]) {
        if (pair[0] === 'ca') state = { ...state, alpha: Number(pair[1]) };
        if (pair[0] === 'SMask') state = { ...state, masked: Boolean(pair[1]) };
        if (pair[0] === 'LW') state = { ...state, lineWidth: Number(pair[1]) };
        if (pair[0] === 'Font') state = { ...state, size: Number((pair[1] as unknown[])[1]) };
      }
    } else if (fn === ops.clip || fn === ops.eoClip) clipNext = true;
    else if (fn === ops.constructPath) {
      const kind = Number(args[0]);
      const bounds = numbers(args[2]);
      const known = bounds.length === 4 && bounds.every(Number.isFinite);
      const box = known ? boxOf(state.ctm, bounds as unknown as Box) : null;
      const half = (state.lineWidth * Math.hypot(state.ctm[0], state.ctm[1])) / 2;
      if (box && fills.has(kind) && state.alpha >= COVER_ALPHA && paint(box, state.color)) {
        return true;
      }
      // A straight line covers what is under it; a frame, only when it is thick.
      const straight = box !== null && (box[0] === box[2] || box[1] === box[3]);
      if (box && strokes.has(kind) && (straight || half * 2 > THICK_LINE)) {
        const [x0, y0, x1, y1] = box;
        if (paint([x0 - half, y0 - half, x1 + half, y1 + half], null)) return true;
      }
      if (clipNext) state = { ...state, clip: intersect(state.clip, box ?? [0, 0, 0, 0]) };
      clipNext = false;
    } else if (fn === ops.shadingFill) {
      if (paint(view, null)) return true;
    } else if (images.has(fn)) {
      if (paint(boxOf(state.ctm, [0, 0, 1, 1]), null)) return true;
      // The QR is an image: nothing goes over it either.
      points.push(at(state.ctm, 0.5, 0.5));
    } else if (fn === ops.beginText) {
      line = IDENTITY;
      text = IDENTITY;
    } else if (fn === ops.setTextMatrix) {
      line = matrixOf(args[0]) ?? matrixOf(args) ?? IDENTITY;
      text = line;
    } else if (fn === ops.setFont) state = { ...state, size: Number(args[1]) };
    else if (fn === ops.setTextRenderingMode) state = { ...state, mode: value };
    else if (fn === ops.setCharSpacing) state = { ...state, charSpacing: value };
    else if (fn === ops.setWordSpacing) state = { ...state, wordSpacing: value };
    else if (fn === ops.setHScale) state = { ...state, scale: value / 100 };
    else if (fn === ops.setTextRise) state = { ...state, rise: value };
    else if (fn === ops.setLeading) state = { ...state, leading: value };
    else if (fn === ops.moveText) move(value, Number(args[1]));
    else if (fn === ops.setLeadingMoveText) {
      state = { ...state, leading: -Number(args[1]) };
      move(value, Number(args[1]));
    } else if (fn === ops.nextLine) move(0, -state.leading);
    else if (fn === ops.showText && show(args[0])) return true;
  }
  return false;
}
