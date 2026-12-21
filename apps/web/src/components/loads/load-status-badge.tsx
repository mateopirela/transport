import {
  brokeredClientStage,
  brokeredCopy,
  loadStatusLabels,
  type BrokeredQuoteStatus,
  type LoadStatus,
} from '@transport/shared';

import { Pill } from '@/components/ui/pill';
import { loadStatusTone } from '@/lib/status-tones';

/** Label shown while Logística reviews a major change requested by the client. */
const CHANGE_UNDER_REVIEW_LABEL = 'Cambio en revisión';

/**
 * The status of a load as a pill (§1.6). A load sent to the platform (I6)
 * shows where its quote is until Transport finds the carrier. While a major
 * change request is pending Logística review, the pill says so instead.
 */
export function LoadStatusBadge({
  status,
  quoteStatus = null,
  changeUnderReview = false,
}: {
  status: LoadStatus;
  quoteStatus?: BrokeredQuoteStatus | null;
  changeUnderReview?: boolean;
}) {
  if (changeUnderReview) {
    return <Pill tone="attention">{CHANGE_UNDER_REVIEW_LABEL}</Pill>;
  }
  const stage = brokeredClientStage(quoteStatus, status);
  if (stage) {
    return (
      <Pill tone={stage === 'quoted' ? 'attention' : 'progress'}>
        {brokeredCopy.shipper.stage[stage]}
      </Pill>
    );
  }
  return <Pill tone={loadStatusTone(status)}>{loadStatusLabels[status]}</Pill>;
}
