import type { PlanOutput } from '../../src/types';
import { runAgentJob } from '../../src/runtime/jobs';
import { notifyClient } from './handler';

runAgentJob('notifier', (input, db) =>
  notifyClient({ requestId: String(input['requestId']), plan: input['plan'] as PlanOutput }, db),
);
