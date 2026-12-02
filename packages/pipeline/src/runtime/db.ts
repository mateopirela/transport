import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import type { AgentName, PipelineRequest, PipelineStatus } from '../types';

export type PipelineDb = SupabaseClient;

/** Service-role client: the agents act for the pipeline, outside RLS. */
export function createPipelineDb(env: NodeJS.ProcessEnv = process.env): PipelineDb {
  const url = env['SUPABASE_URL'];
  const key = env['SUPABASE_SERVICE_ROLE_KEY'];
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function getRequest(db: PipelineDb, requestId: string): Promise<PipelineRequest> {
  const { data, error } = await db
    .from('pipeline_requests')
    .select('*')
    .eq('id', requestId)
    .single();
  if (error) throw new Error(`getRequest failed: ${error.message}`);
  return data as PipelineRequest;
}

/**
 * Move a request through pipeline_transition, which locks the row, checks the
 * transition and logs the step in one transaction: of two runs that try the
 * same step, only one gets through.
 */
export async function transitionRequest(
  db: PipelineDb,
  requestId: string,
  newStatus: PipelineStatus,
  agent: AgentName,
  action: string,
  detail?: string,
): Promise<PipelineRequest> {
  const { data, error } = await db.rpc('pipeline_transition', {
    p_request_id: requestId,
    p_new_status: newStatus,
    p_agent: agent,
    p_action: action,
    p_detail: detail ?? null,
  });
  if (error) {
    throw new Error(`Transition to ${newStatus} failed for ${requestId}: ${error.message}`);
  }
  return data as PipelineRequest;
}

export type RequestFields = Partial<
  Pick<
    PipelineRequest,
    | 'plan'
    | 'branch_name'
    | 'pr_number'
    | 'pr_url'
    | 'review_score'
    | 'fix_iterations'
    | 'preview_url'
    | 'client_summary'
    | 'error_message'
  >
>;

export async function updateRequest(
  db: PipelineDb,
  requestId: string,
  fields: RequestFields,
): Promise<void> {
  const { error } = await db.from('pipeline_requests').update(fields).eq('id', requestId);
  if (error) throw new Error(`updateRequest failed: ${error.message}`);
}
