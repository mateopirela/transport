import {
  brokeredClientStage,
  type BrokeredQuoteStatus,
  type LoadStatus,
} from '@transport/shared';

import { Pill } from '@/components/ui/pill';
import { clientLoadStatusLabel } from '@/lib/loads/status';
import { loadStatusTone } from '@/lib/status-tones';

/**
 * The status of a load as a pill (§1.6), using the client-facing labels
 * (one per stage, no duplicates). A load sent to the platform (I6) shows
 * where its quote is until Transport finds the carrier.
 */
export function LoadStatusBadge({
  status,
  quoteStatus = null,
}: {
  status: LoadStatus;
  quoteStatus?: BrokeredQuoteStatus | null;
}) {
  const label = clientLoadStatusLabel(status, quoteStatus);
  const stage = brokeredClientStage(quoteStatus, status);
  if (stage) {
    return <Pill tone={stage === 'quoted' ? 'attention' : 'progress'}>{label}</Pill>;
  }
  return <Pill tone={loadStatusTone(status)}>{label}</Pill>;
}
