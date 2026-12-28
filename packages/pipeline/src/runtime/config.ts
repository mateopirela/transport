import type { AgentName } from '../types';

export interface RepoConfig {
  readonly owner: string;
  readonly name: string;
  readonly defaultBranch: string;
}

export interface PipelineConfig {
  readonly repo: RepoConfig;
  readonly branchPrefix: string;
  readonly deployTarget: 'vercel' | 'cloudrun';
  /** Blaxel job names, one per agent. */
  readonly jobs: Readonly<Record<AgentName, string>>;
  readonly greptileConfidenceThreshold: number;
  readonly maxFixIterations: number;
}

/** Transport's pipeline: the jobs live in the Blaxel workspace set by BL_WORKSPACE. */
export function pipelineConfig(env: NodeJS.ProcessEnv = process.env): PipelineConfig {
  return {
    repo: {
      owner: env['REPO_OWNER'] ?? 'mateopirela',
      name: env['REPO_NAME'] ?? 'transport',
      defaultBranch: env['REPO_DEFAULT_BRANCH'] ?? 'main',
    },
    branchPrefix: 'pipeline/',
    deployTarget: 'vercel',
    jobs: {
      orchestrator: 'transport-orchestrator',
      planner: 'transport-planner',
      coder: 'transport-coder',
      reviewer: 'transport-reviewer',
      fixer: 'transport-fixer',
      notifier: 'transport-notifier',
    },
    greptileConfidenceThreshold: 4,
    maxFixIterations: 3,
  };
}
