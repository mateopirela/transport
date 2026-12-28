import type { PipelineRequest, PipelineStatus } from '../types';
import { isTerminal } from '../steps';
import type { PipelineDb } from './db';

/** Longer than the slowest step (the coder job can run two hours). */
export const STUCK_THRESHOLD_MINUTES = 180;
export const MAX_RETRIES = 3;
const RETRY_ACTION = 'recovery_retry';

export interface RecoverySummary {
  stuck: number;
  retried: number;
  closed: number;
  /** Closes skipped because the request moved after it was selected. */
  skipped: number;
  failed: number;
}

/**
 * What to do with a request untouched for too long. A pending one never
 * reached the orchestrator, so it is started again up to MAX_RETRIES times.
 * Any other in-progress status lost its run: it is closed through the state
 * machine (rejected where allowed, otherwise cancelled).
 */
export function recoveryAction(
  status: PipelineStatus,
  retries: number,
): 'retry' | 'rejected' | 'cancelled' | 'none' {
  if (isTerminal(status) || status === 'notified') return 'none';
  if (status === 'pending') return retries < MAX_RETRIES ? 'retry' : 'cancelled';
  if (status === 'coded' || status === 'approved') return 'cancelled';
  return 'rejected';
}

async function stuckRequests(db: PipelineDb, now: Date): Promise<PipelineRequest[]> {
  const cutoff = new Date(now.getTime() - STUCK_THRESHOLD_MINUTES * 60_000).toISOString();
  const { data, error } = await db
    .from('pipeline_requests')
    .select('*')
    .not('status', 'in', '(merged,rejected,cancelled,notified)')
    .lt('updated_at', cutoff);
  if (error) throw new Error(`stuckRequests failed: ${error.message}`);
  return (data ?? []) as PipelineRequest[];
}

async function retryCount(db: PipelineDb, requestId: string): Promise<number> {
  const { count, error } = await db
    .from('pipeline_steps')
    .select('id', { count: 'exact', head: true })
    .eq('request_id', requestId)
    .eq('action', RETRY_ACTION);
  if (error) throw new Error(`retryCount failed: ${error.message}`);
  return count ?? 0;
}

export async function runRecovery(
  db: PipelineDb,
  startOrchestrator: (requestId: string) => Promise<void>,
  now = new Date(),
): Promise<RecoverySummary> {
  const stuck = await stuckRequests(db, now);
  const summary: RecoverySummary = {
    stuck: stuck.length,
    retried: 0,
    closed: 0,
    skipped: 0,
    failed: 0,
  };

  for (const request of stuck) {
    try {
      const outcome = await recoverOne(db, request, startOrchestrator);
      if (outcome !== 'none') summary[outcome]++;
    } catch (error) {
      // One request's failure must not hold back the rest of the batch.
      summary.failed++;
      console.error(
        `[recovery] ${request.id} failed:`,
        error instanceof Error ? error.message : error,
      );
    }
  }
  return summary;
}

async function recoverOne(
  db: PipelineDb,
  request: PipelineRequest,
  startOrchestrator: (requestId: string) => Promise<void>,
): Promise<'retried' | 'closed' | 'skipped' | 'none'> {
  const action = recoveryAction(request.status, await retryCount(db, request.id));
  if (action === 'none') return 'none';
  if (action === 'retry') {
    // A log line, not a transition: the request stays pending for the orchestrator.
    const { error } = await db.from('pipeline_steps').insert({
      request_id: request.id,
      agent: 'orchestrator',
      action: RETRY_ACTION,
      detail: `Still pending after ${String(STUCK_THRESHOLD_MINUTES)} min; starting the orchestrator again`,
    });
    if (error) throw new Error(`recovery log failed: ${error.message}`);
    await startOrchestrator(request.id);
    return 'retried';
  }
  const message = `Stuck in ${request.status} for more than ${String(STUCK_THRESHOLD_MINUTES)} min`;
  // Closes only if status and updated_at still match what was selected.
  const { data, error } = await db.rpc('pipeline_recovery_close', {
    p_request_id: request.id,
    p_expected_status: request.status,
    p_expected_updated_at: request.updated_at,
    p_new_status: action,
    p_message: message,
  });
  if (error) throw new Error(`pipeline_recovery_close failed: ${error.message}`);
  return data === true ? 'closed' : 'skipped';
}
