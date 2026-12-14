import { directPublishingCopy as c } from '@transport/shared';
import { describe, expect, it } from 'vitest';

import {
  directPublishingDialog,
  directPublishingDone,
  parseSwitchValue,
} from './direct-publishing';

describe('parseSwitchValue', () => {
  it('reads only "true" and "false"', () => {
    expect(parseSwitchValue('true')).toBe(true);
    expect(parseSwitchValue('false')).toBe(false);
  });

  it('refuses anything else', () => {
    for (const value of [null, '', 'on', '1', 'TRUE', ' true']) {
      expect(parseSwitchValue(value)).toBeNull();
    }
  });
});

describe('directPublishingDialog', () => {
  it('turning it on explains that clients publish directly and Logística stops pricing every load', () => {
    const dialog = directPublishingDialog(false);
    expect(dialog.trigger).toBe(c.turnOn);
    expect(dialog.title).toBe(c.onTitle);
    expect(dialog.body).toMatch(/ofertas/);
    expect(dialog.body).toMatch(/Logística/);
  });

  it('turning it off sends every new load back to Logística', () => {
    const dialog = directPublishingDialog(true);
    expect(dialog.trigger).toBe(c.turnOff);
    expect(dialog.title).toBe(c.offTitle);
    expect(dialog.body).toBe(c.offBody);
  });
});

describe('directPublishingDone', () => {
  it('says what changed', () => {
    expect(directPublishingDone(true)).toBe(c.onDone);
    expect(directPublishingDone(false)).toBe(c.offDone);
  });
});
