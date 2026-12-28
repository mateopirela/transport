// Pipeline domain types. The pipeline_status enum matches the Postgres type
// created by the pipeline migration; keep them in sync.

/** All possible pipeline request statuses, matching the SQL enum. */
export const PIPELINE_STATUSES = [
  'pending',
  'planning',
  'planned',
  'coding',
  'coded',
  'reviewing',
  'fixing',
  'approved',
  'notified',
  'merged',
  'rejected',
  'cancelled',
] as const;
export type PipelineStatus = (typeof PIPELINE_STATUSES)[number];

/** Agent names in the pipeline. */
export const AGENT_NAMES = [
  'orchestrator',
  'planner',
  'coder',
  'reviewer',
  'fixer',
  'notifier',
] as const;
export type AgentName = (typeof AGENT_NAMES)[number];

/** Priority levels for pipeline requests. */
export const PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
export type Priority = (typeof PRIORITIES)[number];

/** A development request submitted to the pipeline. */
export interface PipelineRequest {
  readonly id: string;
  readonly submitted_by: string;
  readonly description: string;
  readonly priority: Priority;
  readonly status: PipelineStatus;
  readonly plan: PlanOutput | null;
  readonly branch_name: string | null;
  readonly pr_number: number | null;
  readonly pr_url: string | null;
  readonly review_score: number | null;
  readonly fix_iterations: number;
  readonly max_iterations: number;
  readonly preview_url: string | null;
  readonly client_summary: string | null;
  readonly error_message: string | null;
  readonly merged_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

/** The plan an agent produces before coding. */
export interface PlanOutput {
  readonly files: readonly PlanFile[];
  readonly approach: string;
  readonly complexity: 'trivial' | 'low' | 'medium' | 'high';
  readonly risks: readonly string[];
  readonly estimatedChanges: number;
}

/** A single file touched by the plan. */
export interface PlanFile {
  readonly path: string;
  readonly action: 'create' | 'modify' | 'delete';
  readonly description: string;
}

/** The result of a code review. */
export interface ReviewResult {
  readonly approved: boolean;
  readonly confidence: number;
  readonly comments: readonly ReviewComment[];
  /** The PR head commit this review covered; only that commit may be merged. */
  readonly headSha?: string;
}

/** A single review comment on a file. */
export interface ReviewComment {
  readonly file: string;
  readonly line: number | null;
  readonly body: string;
  readonly severity: 'info' | 'warning' | 'error';
}

/** An audit log entry for a pipeline request. */
export interface PipelineStep {
  readonly id: string;
  readonly request_id: string;
  readonly agent: AgentName;
  readonly action: string;
  readonly detail: string | null;
  readonly created_at: string;
}

/** A client who may submit pipeline requests. */
export interface PipelineClient {
  readonly id: string;
  readonly user_id: string;
  readonly name: string;
  readonly email: string;
  readonly company: string | null;
  readonly is_active: boolean;
  readonly created_at: string;
}

/** Generic response wrapper for agent outputs. */
export interface AgentResponse<T> {
  readonly success: boolean;
  readonly data?: T;
  readonly error?: string;
}
