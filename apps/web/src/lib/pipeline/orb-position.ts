/**
 * Where the floating requests button sits, so it never covers the actions of
 * a form (X2). A bar of actions that stays at the bottom of the window
 * (`StickyFormActions`, the bar of the load form, the steps of the sign-up)
 * carries this attribute; when one is under the button, the button rises
 * above it.
 */
export const BOTTOM_ACTIONS_ATTRIBUTE = 'data-bottom-actions';

/** The button: 56 px, 24 px from the corner, 16 px above a bar it clears. */
export const ORB_SIZE = 56;
export const ORB_INSET = 24;
export const ORB_GAP = 16;

/** A box on the window, as `getBoundingClientRect` returns it. */
export interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/**
 * The distance in px from the bottom of the window to the bottom of the
 * button: the corner (`ORB_INSET`) unless a bar of actions would sit under
 * it, and then just above the highest of those bars. A bar too tall to
 * clear inside the window (the load form's side column on a short desktop
 * window) is left alone, so the button never leaves the window.
 */
export function orbBottom(bars: readonly Box[], viewport: { width: number; height: number }) {
  const orb: Box = {
    left: viewport.width - ORB_INSET - ORB_SIZE,
    right: viewport.width - ORB_INSET,
    top: viewport.height - ORB_INSET - ORB_SIZE,
    bottom: viewport.height - ORB_INSET,
  };
  let bottom = ORB_INSET;
  for (const bar of bars) {
    const overlaps =
      bar.left < orb.right && bar.right > orb.left && bar.top < orb.bottom && bar.bottom > orb.top;
    if (!overlaps) continue;
    const above = viewport.height - bar.top + ORB_GAP;
    const fits = above + ORB_SIZE + ORB_INSET <= viewport.height;
    if (fits) bottom = Math.max(bottom, above);
  }
  return bottom;
}
