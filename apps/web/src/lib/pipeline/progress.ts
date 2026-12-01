import type { PipelineStatus } from '@transport/pipeline';

import type { Step } from '@/components/ui/steps';

import { pipelineCopy } from './copy';

/** The phases shown in the stepper; sub-statuses map onto them. */
const PHASES = ['pending', 'planning', 'coding', 'reviewing', 'approved', 'notified'] as const;

const PHASE_OF: Partial<Record<PipelineStatus, (typeof PHASES)[number]>> = {
  pending: 'pending',
  planning: 'planning',
  planned: 'planning',
  coding: 'coding',
  coded: 'coding',
  fixing: 'coding',
  reviewing: 'reviewing',
  approved: 'approved',
  notified: 'notified',
};

/**
 * The stepper of a request. A merged request completes every phase. A
 * rejected or cancelled one does not record where it stopped, so its phases
 * stay pending and a last step says how it ended.
 */
export function pipelineProgress(status: PipelineStatus): Step[] {
  if (status === 'merged') {
    return PHASES.map((phase) => ({ label: pipelineCopy.status[phase], state: 'done' }));
  }
  const current = PHASE_OF[status];
  if (!current) {
    return [
      ...PHASES.map((phase) => ({ label: pipelineCopy.status[phase], state: 'upcoming' as const })),
      { label: pipelineCopy.status[status], state: 'current' },
    ];
  }
  const index = PHASES.indexOf(current);
  return PHASES.map((phase, i) => ({
    label: pipelineCopy.status[phase],
    state: i < index ? 'done' : i === index ? 'current' : 'upcoming',
  }));
}
