import {
  clientLoadState,
  clientLoadStateLabels,
  clientLoadStateTone,
  clientTripState,
  type ClientLoadState,
  type TripStatus,
} from '@transport/shared';

import { Pill } from '@/components/ui/pill';
import type { ClientLoad } from '@/lib/loads/queries';

/** A state of the client's loads and trips as a pill (N-D5). */
function ClientStateBadge({ state }: { state: ClientLoadState }) {
  return <Pill tone={clientLoadStateTone(state)}>{clientLoadStateLabels[state]}</Pill>;
}

/** Where a load of the client is, in its words. */
export function ClientLoadBadge({
  load,
}: {
  load: Pick<ClientLoad, 'status' | 'brokered_status' | 'trip_status'>;
}) {
  return (
    <ClientStateBadge
      state={clientLoadState({
        status: load.status,
        quoteStatus: load.brokered_status,
        tripStatus: load.trip_status,
      })}
    />
  );
}

/** Where a trip of the client is, in the same words. Its steps tell the rest. */
export function ClientTripBadge({ status }: { status: TripStatus }) {
  return <ClientStateBadge state={clientTripState(status)} />;
}
