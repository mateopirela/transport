import { describe, expect, it } from 'vitest';

import { ORB_GAP, ORB_INSET, orbBottom } from './orb-position';

// A phone in portrait, as checked by hand (375 × 812).
const phone = { width: 375, height: 812 };
const bar = (top: number, bottom = phone.height) => ({ top, bottom, left: 0, right: 375 });

describe('orbBottom', () => {
  it('keeps the corner when the screen has no bar of actions', () => {
    expect(orbBottom([], phone)).toBe(ORB_INSET);
  });

  it('rises above a bar fixed to the bottom of the window', () => {
    // The load form's bar on a phone: 69 px tall.
    expect(orbBottom([bar(743)], phone)).toBe(812 - 743 + ORB_GAP);
  });

  it('clears the highest bar when there are two', () => {
    expect(orbBottom([bar(743), bar(680, 743)], phone)).toBe(812 - 680 + ORB_GAP);
  });

  it('ignores a bar that is not under the button', () => {
    // Still in the middle of a short page.
    expect(orbBottom([bar(300, 370)], phone)).toBe(ORB_INSET);
    // In a column to the left, as in the desktop layout.
    expect(orbBottom([{ top: 700, bottom: 812, left: 0, right: 200 }], phone)).toBe(ORB_INSET);
    // Below the window.
    expect(orbBottom([bar(900, 970)], phone)).toBe(ORB_INSET);
  });

  it('stays in the corner when there is no room above the bar', () => {
    // The load form's side column on a 1440 × 400 window: sticky 24 px from the top.
    const desktop = { width: 1440, height: 400 };
    const column = { top: 24, bottom: 600, left: 1100, right: 1400 };
    expect(orbBottom([column], desktop)).toBe(ORB_INSET);
  });
});
