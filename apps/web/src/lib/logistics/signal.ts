import { isTripActive, type TripStatus } from '@transport/shared';

import { NO_SIGNAL_AFTER_MS } from '../trips/tracking';

/** A trip on the road whose last point is older than the phone's batches explain. */
export function isLogisticsSignalLost(
  status: TripStatus,
  lastLocatedAt: string | null,
  now: Date,
): boolean {
  return (
    lastLocatedAt !== null &&
    isTripActive(status) &&
    now.getTime() - Date.parse(lastLocatedAt) > NO_SIGNAL_AFTER_MS
  );
}
