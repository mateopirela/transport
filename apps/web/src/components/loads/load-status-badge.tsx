import { loadStatusLabels, type LoadStatus } from '@transport/shared';

import { Pill } from '@/components/ui/pill';
import { loadStatusTone } from '@/lib/status-tones';

/**
 * The status of a load as a pill (§1.6), for the carriers and the admin. The
 * client reads its own words: ClientStateBadge.
 */
export function LoadStatusBadge({ status }: { status: LoadStatus }) {
  return <Pill tone={loadStatusTone(status)}>{loadStatusLabels[status]}</Pill>;
}
