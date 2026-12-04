import { describe, expect, it } from 'vitest';

import { locallyConfirmedAt } from './route-ack';

const BEFORE = '2026-12-03T18:29:00.000Z';
const CONFIRMED = '2026-12-03T18:30:00.000Z';
const AFTER = '2026-12-03T18:31:00.000Z';
const SERVER = '2026-12-03T18:30:01.000Z';

describe('locallyConfirmedAt (D31-E1)', () => {
  it('is the server’s moment whenever the trip brings one', () => {
    expect(locallyConfirmedAt(SERVER, null, AFTER)).toBe(SERVER);
    expect(locallyConfirmedAt(SERVER, CONFIRMED, BEFORE)).toBe(SERVER);
  });

  it('is not confirmed without either', () => {
    expect(locallyConfirmedAt(null, null, AFTER)).toBeNull();
  });

  it('is the confirmation just made while the trip on screen was read before it', () => {
    expect(locallyConfirmedAt(null, CONFIRMED, BEFORE)).toBe(CONFIRMED);
  });

  it('survives the trip saved on the phone coming back when the signal is lost', () => {
    // The saved copy was read before the confirmation: the operator can still leave offline.
    expect(locallyConfirmedAt(null, CONFIRMED, BEFORE)).toBe(CONFIRMED);
    // A copy saved by a build from before T3 has no moment of its own.
    expect(locallyConfirmedAt(null, CONFIRMED, undefined)).toBe(CONFIRMED);
    expect(locallyConfirmedAt(null, CONFIRMED, null)).toBe(CONFIRMED);
    expect(locallyConfirmedAt(null, CONFIRMED, 'not a date')).toBe(CONFIRMED);
  });

  it('gives way to a server read made after it: a route assigned again is confirmed again', () => {
    expect(locallyConfirmedAt(null, CONFIRMED, AFTER)).toBeNull();
  });

  it('stands against a read that began at the very moment of the confirmation', () => {
    expect(locallyConfirmedAt(null, CONFIRMED, CONFIRMED)).toBe(CONFIRMED);
  });
});
