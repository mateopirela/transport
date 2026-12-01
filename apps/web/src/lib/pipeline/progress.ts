import type { PipelineStatus } from '@transport/pipeline';
import type { Step } from '@/components/ui/steps';
import type { StepState } from '@/components/ui/variants';

import { pipelineCopy } from './copy';

/**
 * The ordered phases shown in the stepper. Some DB statuses are sub-phases
 * within a visible step (e.g. planned/coded/fixing are within their parent).
 */
const PHASE_ORDER: PipelineStatus[] = [
  'pending',
  'planning',
  'coding',
  'reviewing',
  'approved',
  'notified',
];

/** Map a pipeline status to its visible phase index. */
function phaseIndex(status: PipelineStatus): number {
  switch (status) {
    case 'pending':
      return 0;
    case 'planning':
    case 'planned':
      return 1;
    case 'coding':
    case 'coded':
    case 'fixing':
      return 2;
    case 'reviewing':
      return 3;
    case 'approved':
      return 4;
    case 'notified':
    case 'merged':
      return 5;
    case 'rejected':
    case 'cancelled':
      // Terminal states: everything stays as-is; handled below.
      return -1;
    default:
      return -1;
  }
}

/** Build the Steps array for a request's current status. */
export function pipelineProgress(status: PipelineStatus): Step[] {
  const isTerminal = status === 'rejected' || status === 'cancelled' || status === 'merged';
  const currentIdx = phaseIndex(status);

  return PHASE_ORDER.map((phase, idx) => {
    let state: StepState;
    if (isTerminal) {
      // For merged: all steps done. For rejected/cancelled: steps up to current are done.
      if (status === 'merged') {
        state = 'done';
      } else {
        state = idx <= currentIdx || currentIdx === -1 ? 'done' : 'upcoming';
      }
    } else if (idx < currentIdx) {
      state = 'done';
    } else if (idx === currentIdx) {
      state = 'current';
    } else {
      state = 'upcoming';
    }

    return {
      label: pipelineCopy.status[phase],
      state,
    };
  });
}
