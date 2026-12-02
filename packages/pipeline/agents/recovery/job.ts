import { blJob, blStartJob } from '@blaxel/core';

import { pipelineConfig } from '../../src/runtime/config';
import { createPipelineDb } from '../../src/runtime/db';
import { initBlaxelAuth } from '../../src/runtime/jobs';
import { log } from '../../src/runtime/log';
import { runRecovery } from '../../src/runtime/recovery';

blStartJob(async () => {
  initBlaxelAuth();
  const orchestrator = blJob(pipelineConfig().jobs.orchestrator);
  const summary = await runRecovery(createPipelineDb(), async (requestId) => {
    await orchestrator.createExecution({ tasks: [{ requestId }] });
  });
  log(
    `[recovery] stuck=${String(summary.stuck)} retried=${String(summary.retried)} closed=${String(summary.closed)}`,
  );
});
