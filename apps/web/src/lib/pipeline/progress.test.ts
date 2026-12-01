import { PIPELINE_STATUSES, PRIORITIES } from '@transport/pipeline';
import { describe, expect, it } from 'vitest';

import { pipelineCopy, priorityTone, statusTone } from './copy';
import { pipelineProgress } from './progress';

const states = (status: (typeof PIPELINE_STATUSES)[number]) =>
  pipelineProgress(status).map((s) => s.state);

describe('pipelineProgress', () => {
  it('marks the current phase and what comes before it', () => {
    expect(states('pending')).toEqual([
      'current',
      'upcoming',
      'upcoming',
      'upcoming',
      'upcoming',
      'upcoming',
    ]);
    expect(states('fixing')).toEqual([
      'done',
      'done',
      'current',
      'upcoming',
      'upcoming',
      'upcoming',
    ]);
  });

  it('leaves the phases of a stopped request pending and says how it ended', () => {
    const steps = pipelineProgress('cancelled');
    expect(steps.slice(0, -1).every((s) => s.state === 'upcoming')).toBe(true);
    expect(steps.at(-1)).toEqual({ label: 'Cancelado', state: 'current' });
    expect(pipelineProgress('rejected').at(-1)?.label).toBe('Rechazado');
  });

  it('completes every phase once merged', () => {
    expect(states('merged').every((s) => s === 'done')).toBe(true);
  });

  it('has a label, a status tone and a priority tone for every value', () => {
    for (const status of PIPELINE_STATUSES) {
      expect(pipelineCopy.status[status]).toBeTruthy();
      expect(statusTone(status)).toBeTruthy();
    }
    for (const priority of PRIORITIES) {
      expect(pipelineCopy.priority[priority]).toBeTruthy();
      expect(priorityTone(priority)).toBeTruthy();
    }
  });
});
