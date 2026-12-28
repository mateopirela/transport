// Deployment settings of each AWS environment (docs/plan-aws.md §8).
//
// The stage comes from the CDK context (`cdk deploy -c stage=staging`), set by
// .github/workflows/deploy-aws.yml from the GitHub environment. Accounts are
// separate (transport-staging and transport-prod), so stacks have the same
// names in both and the account is the one of the OIDC role that deploys.

export const STAGES = ['staging', 'production'] as const;
export type Stage = (typeof STAGES)[number];

export interface StageConfig {
  readonly stage: Stage;
  /** us-east-1 for both accounts (docs/plan-aws.md §3, "Región"). */
  readonly region: string;
  /** Availability Zones of the VPC. */
  readonly maxAzs: number;
  /**
   * Availability Zones that get a copy of each interface endpoint. Interface
   * endpoints are billed per hour and per AZ, so staging keeps one copy (the
   * other AZ reaches it inside the VPC) and production one per AZ.
   */
  readonly interfaceEndpointAzs: number;
  /**
   * AWS30: no interface endpoints at all (`-c idle=true`). They are most of
   * what the network costs, and nothing needs them while the database and
   * PostgREST are deleted.
   */
  readonly idle?: boolean;
  /** Days that VPC flow logs are kept in CloudWatch Logs. */
  readonly flowLogRetentionDays: number;
}

const CONFIGS: Record<Stage, StageConfig> = {
  staging: {
    stage: 'staging',
    region: 'us-east-1',
    maxAzs: 2,
    interfaceEndpointAzs: 1,
    flowLogRetentionDays: 30,
  },
  production: {
    stage: 'production',
    region: 'us-east-1',
    maxAzs: 2,
    interfaceEndpointAzs: 2,
    flowLogRetentionDays: 365,
  },
};

export function isStage(value: unknown): value is Stage {
  return typeof value === 'string' && (STAGES as readonly string[]).includes(value);
}

/**
 * Settings of the stage named in the CDK context. A missing stage means
 * staging (local `cdk synth`, CI); an unknown one fails, so a typo can never
 * synthesize production settings by accident.
 */
export function resolveStageConfig(stage: unknown, idle?: unknown): StageConfig {
  const config = stageConfig(stage);
  if (idle === undefined || idle === 'false') return config;
  if (idle !== 'true') throw new Error(`idle must be true or false, not "${String(idle)}".`);
  return { ...config, idle: true };
}

function stageConfig(stage: unknown): StageConfig {
  if (stage === undefined || stage === null || stage === '') return CONFIGS.staging;
  if (!isStage(stage)) {
    throw new Error(`Unknown stage "${String(stage)}": use one of ${STAGES.join(', ')}.`);
  }
  return CONFIGS[stage];
}
