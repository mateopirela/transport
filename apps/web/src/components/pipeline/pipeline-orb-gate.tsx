import 'server-only';

import { getViewer } from '@/lib/session';

import { PipelineOrb } from './pipeline-orb';

/** Renders the change-request button for every signed-in account (P2). */
export async function PipelineOrbGate() {
  return (await getViewer()) ? <PipelineOrb /> : null;
}
