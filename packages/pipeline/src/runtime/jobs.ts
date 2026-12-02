import { randomUUID } from 'node:crypto';

import { blJob, blStartJob, initialize } from '@blaxel/core';

import type { AgentName, AgentResponse } from '../types';
import { createPipelineDb, type PipelineDb } from './db';
import { log } from './log';

/** SANDBOX_API_KEY: the platform reserves BL_API_KEY, so the key comes under its own name. */
export function initBlaxelAuth(env: NodeJS.ProcessEnv = process.env): void {
  const apiKey = env['SANDBOX_API_KEY'];
  if (apiKey) initialize({ workspace: env['BL_WORKSPACE'] ?? 'mateo', apiKey });
}

export async function saveJobResult(
  db: PipelineDb,
  resultKey: string,
  requestId: string,
  agent: AgentName,
  response: AgentResponse<unknown>,
): Promise<void> {
  const { error } = await db
    .from('pipeline_job_results')
    .upsert({ result_key: resultKey, request_id: requestId, agent, response });
  if (error) throw new Error(`saveJobResult failed: ${error.message}`);
}

export async function readJobResult(
  db: PipelineDb,
  resultKey: string,
): Promise<AgentResponse<unknown> | null> {
  const { data, error } = await db
    .from('pipeline_job_results')
    .select('response')
    .eq('result_key', resultKey)
    .maybeSingle();
  if (error) throw new Error(`readJobResult failed: ${error.message}`);
  return (data?.response as AgentResponse<unknown> | undefined) ?? null;
}

/**
 * A worker job: read the task the orchestrator sent, run the handler and store
 * its response under the task's resultKey, where the orchestrator reads it.
 */
export function runAgentJob(
  agent: AgentName,
  handler: (input: Record<string, unknown>, db: PipelineDb) => Promise<AgentResponse<unknown>>,
): void {
  blStartJob(async (args: Record<string, unknown>) => {
    initBlaxelAuth();
    const { resultKey, ...input } = args;
    if (typeof resultKey !== 'string') throw new Error('resultKey is required.');
    const requestId = String(input['requestId']);
    const db = createPipelineDb();
    log(`[${agent}] Job started for request ${requestId}`);
    let response: AgentResponse<unknown>;
    try {
      response = await handler(input, db);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[${agent}] Job failed:`, message);
      response = { success: false, error: message };
    }
    await saveJobResult(db, resultKey, requestId, agent, response);
    log(`[${agent}] Job finished: success=${String(response.success)}`);
  });
}

const POLL_INTERVAL_MS = 15_000;
const TERMINAL = new Set(['succeeded', 'completed', 'failed', 'cancelled']);

/** Start one execution of a worker job, wait for it and return the response it stored. */
export async function runJob(
  db: PipelineDb,
  jobName: string,
  input: Record<string, unknown>,
  maxWaitMs: number,
): Promise<AgentResponse<unknown>> {
  const resultKey = randomUUID();
  const job = blJob(jobName);
  const executionId = await job.createExecution({ tasks: [{ ...input, resultKey }] });
  log(`[orchestrator] Started ${jobName} execution ${executionId}`);

  const deadline = Date.now() + maxWaitMs;
  let status = 'unknown';
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    const stored = await readJobResult(db, resultKey).catch(() => null);
    if (stored) {
      log(`[orchestrator] ${jobName} finished: success=${String(stored.success)}`);
      return stored;
    }
    try {
      status = await job.getExecutionStatus(executionId);
    } catch {
      continue;
    }
    if (TERMINAL.has(status)) {
      const late = await readJobResult(db, resultKey);
      if (late) return late;
      return {
        success: false,
        error: `${jobName} execution ${executionId} ended (${status}) without storing a result.`,
      };
    }
  }
  return {
    success: false,
    error: `${jobName} did not finish within ${String(Math.round(maxWaitMs / 60_000))} min (last status ${status}).`,
  };
}
