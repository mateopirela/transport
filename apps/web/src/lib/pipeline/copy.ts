import type { PipelineStatus, Priority } from '@transport/pipeline';
import { pipelineCopy } from '@transport/shared';

import type { PillTone } from '@/components/ui/pill';

export { pipelineCopy };

/** Map pipeline status to the design-system pill tone. */
export function statusTone(status: PipelineStatus): PillTone {
  switch (status) {
    case 'pending':
      return 'inactive';
    case 'planning':
    case 'planned':
    case 'coding':
    case 'coded':
    case 'fixing':
      return 'progress';
    case 'reviewing':
      return 'pending';
    case 'approved':
    case 'notified':
    case 'merged':
      return 'done';
    case 'rejected':
    case 'cancelled':
      return 'problem';
  }
}

/** Map priority to pill tone. */
export function priorityTone(priority: Priority): PillTone {
  switch (priority) {
    case 'low':
      return 'inactive';
    case 'medium':
      return 'done';
    case 'high':
      return 'pending';
    case 'critical':
      return 'problem';
  }
}
