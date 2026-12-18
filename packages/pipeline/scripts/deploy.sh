#!/usr/bin/env bash
# Deploy the pipeline agents to Blaxel as jobs, one bundle per agent: the
# shared src/ plus agents/<name>/, a generated package.json that runs
# agents/<name>/job.ts with tsx, and a .env with only the keys that agent uses.
#
#   packages/pipeline/scripts/deploy.sh [agent] [--dry-run | --prompt]
#
# Keys come from the environment (or are asked for with --prompt); none is
# ever written to the repo.
set -euo pipefail

pipeline_dir="$(cd "$(dirname "$0")/.." && pwd)"
all_agents=(orchestrator planner coder reviewer fixer notifier recovery)
agents=("${all_agents[@]}")
selected=""
dry_run=false
prompt=false
while (($#)); do
  case "$1" in
    --dry-run) dry_run=true ;;
    --prompt) prompt=true ;;
    orchestrator | planner | coder | reviewer | fixer | notifier | recovery)
      if [[ -n "$selected" ]]; then
        echo "Select one agent at a time." >&2
        exit 2
      fi
      selected="$1"
      ;;
    -h | --help)
      echo "Usage: $0 [${all_agents[*]// /|}] [--dry-run | --prompt]"
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 2
      ;;
  esac
  shift
done
if [[ -n "$selected" ]]; then agents=("$selected"); fi

workspace="$(bl workspaces --current)"
if [[ -z "$workspace" ]]; then
  echo "Select a Blaxel workspace with bl workspaces before deploying." >&2
  exit 1
fi

umask 077
staging="$(mktemp -d "${TMPDIR:-/tmp}/transport-pipeline.XXXXXXXX")"
trap 'rm -rf -- "$staging"' EXIT

for agent in "${agents[@]}"; do
  app_dir="$staging/$agent"
  node --input-type=module - "$pipeline_dir" "$agent" "$app_dir" "$workspace" "$dry_run" "$prompt" <<'JS'
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [pipelineDir, role, appDir, workspace, dryRun, prompt] = process.argv.slice(2);
const pkg = JSON.parse(readFileSync(join(pipelineDir, 'package.json'), 'utf8'));

// Every job stores its result in pipeline_job_results (Supabase) and reaches
// Blaxel with SANDBOX_API_KEY (the platform reserves BL_API_KEY).
const base = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SANDBOX_API_KEY'];
const required = {
  orchestrator: [...base, 'GITHUB_TOKEN'],
  planner: [...base, 'ANTHROPIC_API_KEY', 'GITHUB_TOKEN'],
  coder: [...base, 'ANTHROPIC_API_KEY', 'GITHUB_TOKEN'],
  reviewer: [...base, 'GREPTILE_API_KEY', 'GITHUB_TOKEN'],
  fixer: [...base, 'ANTHROPIC_API_KEY', 'GITHUB_TOKEN'],
  notifier: [...base, 'ANTHROPIC_API_KEY', 'RESEND_API_KEY', 'RESEND_FROM'],
  recovery: base,
}[role];
const optional = ['LLM_MODEL', 'APP_URL', 'REPO_OWNER', 'REPO_NAME', 'REPO_DEFAULT_BRANCH',
  'GREPTILE_REPOSITORY_ID', 'GREPTILE_ORGANIZATION'];

mkdirSync(join(appDir, 'agents'), { recursive: true });
cpSync(join(pipelineDir, 'src'), join(appDir, 'src'), {
  recursive: true,
  filter: (path) => !path.endsWith('.test.ts'),
});
cpSync(join(pipelineDir, 'agents', role), join(appDir, 'agents', role), { recursive: true });
cpSync(join(pipelineDir, 'agents', role, 'blaxel.toml'), join(appDir, 'blaxel.toml'));
const entry = `tsx agents/${role}/job.ts`;
writeFileSync(
  join(appDir, 'package.json'),
  JSON.stringify(
    {
      name: `transport-${role}`,
      private: true,
      type: 'module',
      scripts: { start: entry, prod: entry },
      dependencies: { ...pkg.dependencies, tsx: '4.21.0' },
    },
    null,
    2,
  ) + '\n',
);
writeFileSync(join(appDir, '.blaxelignore'), '.env\n');

if (dryRun === 'false') {
  const lines = [`BL_WORKSPACE='${workspace}'`];
  const add = (key, value) => {
    if (/['\r\n]/.test(value)) throw new Error(`${key} must be one line without apostrophes.`);
    lines.push(`${key}='${value}'`);
  };
  for (const key of required) {
    let value = process.env[key];
    if (!value && prompt === 'true') {
      value = spawnSync(
        'bash',
        ['-c', 'read -r -s -p "$1: " v </dev/tty; printf "\\n" >&2; printf "%s" "$v"', 'ask', key],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
      ).stdout;
    }
    if (!value) throw new Error(`Set ${key} before deploying ${role}.`);
    if (key === 'ANTHROPIC_API_KEY' && value.startsWith('sk-ant-oat')) {
      throw new Error('ANTHROPIC_API_KEY must be a Claude Console API key.');
    }
    add(key, value);
  }
  for (const key of optional) if (process.env[key]) add(key, process.env[key]);
  writeFileSync(join(appDir, '.env'), lines.join('\n') + '\n', { mode: 0o600 });
}
JS

  # Blaxel builds with `npm ci`, which needs a lockfile for the generated package.json.
  (cd "$app_dir" && npm install --package-lock-only --ignore-scripts --no-audit --no-fund >/dev/null)

  if $dry_run; then
    (cd "$app_dir" && bl deploy --workspace "$workspace" --env-file /dev/null --yes --dryrun)
  else
    (cd "$app_dir" && bl deploy --workspace "$workspace" --env-file .env --yes --wait --timeout 15m)
  fi
done
