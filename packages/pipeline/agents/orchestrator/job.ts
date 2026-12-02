import { blStartJob } from '@blaxel/core';

import { pipelineConfig } from '../../src/runtime/config';
import { createPipelineDb } from '../../src/runtime/db';
import { initBlaxelAuth } from '../../src/runtime/jobs';
import { log } from '../../src/runtime/log';
import { runPipeline } from './handler';

blStartJob(async (args: { requestId?: unknown }) => {
  if (typeof args.requestId !== 'string' || !args.requestId) {
    throw new Error('requestId is required.');
  }
  initBlaxelAuth();
  log(`[orchestrator] Job started for ${args.requestId}`);
  await runPipeline(args.requestId, pipelineConfig(), createPipelineDb());
});
