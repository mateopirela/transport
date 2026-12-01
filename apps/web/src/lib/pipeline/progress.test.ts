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
