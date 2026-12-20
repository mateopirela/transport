import { NO_SIGNAL_AFTER_MS } from '../trips/tracking';
import { describe, expect, it } from 'vitest';

import { isLogisticsSignalLost } from './signal';

const now = new Date('2026-12-20T12:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();

describe('isLogisticsSignalLost', () => {
  it('is false for a trip that has no position yet', () => {
    expect(isLogisticsSignalLost('in_transit', null, now)).toBe(false);
  });

  it('is false at exactly the limit and true one millisecond after', () => {
    expect(isLogisticsSignalLost('in_transit', ago(NO_SIGNAL_AFTER_MS), now)).toBe(false);
    expect(isLogisticsSignalLost('in_transit', ago(NO_SIGNAL_AFTER_MS + 1), now)).toBe(true);
  });

  it('is false for a recent position', () => {
    expect(isLogisticsSignalLost('in_transit', ago(1000), now)).toBe(false);
  });

  it('is false for a finished trip however old its last point is', () => {
    expect(isLogisticsSignalLost('closed', ago(NO_SIGNAL_AFTER_MS * 10), now)).toBe(false);
    expect(isLogisticsSignalLost('cancelled', ago(NO_SIGNAL_AFTER_MS * 10), now)).toBe(false);
  });
});
