// Pipeline state machine. Defines valid transitions between pipeline statuses.
// The database RPC enforces the same rules; keep them in sync.

import type { PipelineStatus } from './types';

/** Map of each status to the statuses it may transition to. */
export const VALID_TRANSITIONS: ReadonlyMap<PipelineStatus, readonly PipelineStatus[]> = new Map([
  ['pending', ['planning', 'cancelled']],
  ['planning', ['planned', 'rejected', 'cancelled']],
  ['planned', ['coding', 'rejected', 'cancelled']],
  ['coding', ['coded', 'rejected', 'cancelled']],
  ['coded', ['reviewing', 'cancelled']],
  ['reviewing', ['approved', 'fixing', 'rejected', 'cancelled']],
  ['fixing', ['coded', 'rejected', 'cancelled']],
  ['approved', ['notified', 'cancelled']],
  ['notified', ['merged', 'cancelled']],
  ['merged', []],
  ['rejected', []],
  ['cancelled', []],
]);

/** Statuses with no outgoing transitions. */
export const TERMINAL_STATUSES: ReadonlySet<PipelineStatus> = new Set([
  'merged',
  'rejected',
  'cancelled',
]);

/** Whether `from` → `to` is a valid pipeline transition. */
export function validateTransition(from: PipelineStatus, to: PipelineStatus): boolean {
  const allowed = VALID_TRANSITIONS.get(from);
  return allowed !== undefined && allowed.includes(to);
}

/** Whether the given status has no further transitions. */
export function isTerminal(status: PipelineStatus): boolean {
  return TERMINAL_STATUSES.has(status);
}
