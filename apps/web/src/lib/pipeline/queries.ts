import 'server-only';

import type { PipelineRequest, PipelineStep } from '@transport/pipeline';

import type { Supabase } from '../viewer';

// `plan` is jsonb and `priority`/`agent` are text in the generated types; the
// database checks keep them within the pipeline package's unions.

/** Whether the signed-in user is an active pipeline client (P1). */
export async function isPipelineClient(supabase: Supabase): Promise<boolean> {
  const { data } = await supabase.rpc('is_pipeline_client');
  return data === true;
}

/** A single pipeline request of the viewer (RLS limits it to their own); throws if loading fails. */
export async function getClientRequest(
  supabase: Supabase,
  requestId: string,
): Promise<PipelineRequest | null> {
  const { data, error } = await supabase
    .from('pipeline_requests')
    .select('*')
    .eq('id', requestId)
    .maybeSingle();
  // 22P02: not a uuid, so no such request. Any other failure goes to the error page.
  if (error && error.code !== '22P02') throw new Error(error.message);
  return data as PipelineRequest | null;
}

/** The viewer's pipeline requests, most recent first. */
export async function listClientRequests(
  supabase: Supabase,
  userId: string,
  { page = 1, perPage = 20 }: { page?: number; perPage?: number } = {},
): Promise<{ rows: PipelineRequest[]; total: number; error: boolean }> {
  const from = (page - 1) * perPage;
  const { data, count, error } = await supabase
    .from('pipeline_requests')
    .select('*', { count: 'exact' })
    .eq('submitted_by', userId)
    .order('created_at', { ascending: false })
    .range(from, from + perPage - 1);
  return { rows: (data ?? []) as PipelineRequest[], total: count ?? 0, error: error !== null };
}

/** The steps of a pipeline request, oldest first; throws if loading fails. */
export async function getClientRequestSteps(
  supabase: Supabase,
  requestId: string,
): Promise<PipelineStep[]> {
  const { data, error } = await supabase
    .from('pipeline_steps')
    .select('*')
    .eq('request_id', requestId)
    .order('created_at', { ascending: true });
  if (error && error.code !== '22P02') throw new Error(error.message);
  return (data ?? []) as PipelineStep[];
}
