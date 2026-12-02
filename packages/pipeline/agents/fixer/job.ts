import type { ReviewComment } from '../../src/types';
import { pipelineConfig } from '../../src/runtime/config';
import { runAgentJob } from '../../src/runtime/jobs';
import { fixCode } from './handler';

runAgentJob('fixer', (input) =>
  fixCode({
    requestId: String(input['requestId']),
    repo: pipelineConfig().repo,
    branchName: String(input['branchName']),
    reviewComments: Array.isArray(input['reviewComments'])
      ? (input['reviewComments'] as ReviewComment[])
      : [],
    iteration: typeof input['iteration'] === 'number' ? input['iteration'] : 1,
  }),
);
