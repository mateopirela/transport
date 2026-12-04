import { describe, expect, it } from 'vitest';

import { locallyConfirmedAt } from './route-ack';

const SERVER = '2026-12-03T18:30:00Z';
const LOCAL = '2026-12-03T18:31:00Z';

describe('locallyConfirmedAt (D31-E1)', () => {
  const trip = { id: 'trip' };

  it('is the server’s moment when the trip brings one', () => {
    expect(locallyConfirmedAt(SERVER, null, trip)).toBe(SERVER);
    expect(locallyConfirmedAt(SERVER, { trip, at: LOCAL }, trip)).toBe(SERVER);
  });

  it('is the confirmation just made, on the copy of the trip it was made on', () => {
    expect(locallyConfirmedAt(null, { trip, at: LOCAL }, trip)).toBe(LOCAL);
  });

  it('is not confirmed without either', () => {
    expect(locallyConfirmedAt(null, null, trip)).toBeNull();
  });

  it('never carries over to a reloaded trip: a route assigned again is confirmed again', () => {
    // Same trip, newer copy: the server cleared the confirmation (the
    // coordinator changed the operator or the unit).
    const reloaded = { id: 'trip' };
    expect(locallyConfirmedAt(null, { trip, at: LOCAL }, reloaded)).toBeNull();
  });
});
