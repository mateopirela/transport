import { pipelineConfig } from '../../src/runtime/config';
import { runAgentJob } from '../../src/runtime/jobs';
import { planChanges } from './handler';

runAgentJob('planner', (input) =>
  planChanges(
    { requestId: String(input['requestId']), description: String(input['description']) },
    pipelineConfig().repo,
  ),
);
