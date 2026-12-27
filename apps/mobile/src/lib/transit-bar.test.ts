import { nextOperatorEvent, TRIP_STATUSES } from '@transport/shared';
import { describe, expect, it } from 'vitest';

import { finishPending, showsTransitBar, TRANSIT_BAR_STATUSES } from './transit-bar';

describe('the bar in transit', () => {
  it('shows from leaving with the load until it is delivered, and in no other status', () => {
    expect(TRIP_STATUSES.filter(showsTransitBar)).toEqual([
      'in_transit',
      'at_delivery',
      'unloading',
    ]);
  });

  it('asks for the step the trip is on before finishing it', () => {
    for (const status of TRANSIT_BAR_STATUSES) {
      const pending = finishPending(status, 0);
      if (status === 'unloading') expect(pending).toBeNull();
      else expect(pending).toEqual({ kind: 'step', step: nextOperatorEvent(status), photos: 0 });
    }
  });

  it('asks for the photos of the delivery once unloading', () => {
    expect(finishPending('unloading', 2)).toEqual({ kind: 'photos', photos: 2 });
  });
});
