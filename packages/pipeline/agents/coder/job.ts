import type { PlanOutput } from '../../src/types';
import { pipelineConfig } from '../../src/runtime/config';
import { runAgentJob } from '../../src/runtime/jobs';
import { executeCode } from './handler';

runAgentJob('coder', (input) => {
  const config = pipelineConfig();
  return executeCode({
    requestId: String(input['requestId']),
    plan: input['plan'] as PlanOutput,
    repo: config.repo,
    branchPrefix: config.branchPrefix,
  });
});
