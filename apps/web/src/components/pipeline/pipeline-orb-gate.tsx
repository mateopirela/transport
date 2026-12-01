import 'server-only';

import { isPipelineClient } from '@/lib/pipeline/queries';
import { getViewer } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';

import { PipelineOrb } from './pipeline-orb';

/** Renders the change-request button only for active pipeline clients (P1). */
export async function PipelineOrbGate() {
  if (!(await getViewer())) return null;
  const supabase = await createClient();
  if (!supabase || !(await isPipelineClient(supabase))) return null;
  return <PipelineOrb />;
}
