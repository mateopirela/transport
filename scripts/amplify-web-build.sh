#!/usr/bin/env sh
# Builds the web app (apps/web) for AWS Amplify (AWS4, docs/plan-aws.md §8)
# and checks the artifacts that `aws amplifygen3 deploy --prebuilt` uploads.
#
#   sh scripts/amplify-web-build.sh
#
# CI runs it on every PR (ci.yml, job "web (amplify build)") and deploy-aws.yml
# runs it before deploying to the staging account. It needs no AWS
# credentials: it only installs and builds.
#
# Why a hoisted install: the Amplify Next.js adapter packages the proxy
# (apps/web/src/proxy.ts) into its own compute bundle and cannot follow the
# symlinks of pnpm's isolated store ("middleware asset ... is a directory link
# the middleware compute cannot package"). With a flat node_modules it can.
# The setting is an environment variable, not a change to pnpm-workspace.yaml,
# so local development, Vercel and the rest of CI keep the isolated layout.
# It must stay set during the build too: `next build` runs through pnpm, which
# reinstalls before running when the layout differs from its settings.
#
# NEXT_PUBLIC_* values are inlined at build time: pass them in the environment
# of this script (deploy-aws.yml reads them from the GitHub environment).
# Without NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY the web
# still builds and shows its "not configured" notice.
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
web="$root/apps/web"

export pnpm_config_node_linker=hoisted
export npm_config_node_linker=hoisted
export NEXT_TELEMETRY_DISABLED=1
export AWS_AMPLIFY_TELEMETRY=0

cd "$root"
# A previous isolated install leaves symlinks that a hoisted install keeps.
if [ -d node_modules/.pnpm ] && [ "$(ls -A node_modules/.pnpm | grep -v '^lock.yaml$' || true)" != "" ]; then
  echo "node_modules has pnpm's isolated layout; remove every node_modules folder first." >&2
  exit 1
fi
pnpm install --frozen-lockfile

cd "$web"
rm -rf .amplify
# The adapter (devDependency, pinned in the lockfile) runs `next build` and
# writes .amplify/ with the static files, the server compute and the proxy's
# own compute.
pnpm exec adapter-nextjs

manifest="$web/.amplify/deployment-manifest.json"
node --input-type=module - "$manifest" <<'EOF'
import { readFileSync } from 'node:fs';

const path = process.argv[2];
const manifest = JSON.parse(readFileSync(path, 'utf8'));
const errors = [];
if (!manifest.compute?.default) errors.push('no default compute (server rendering)');
// proxy.ts must run on every matching request before the cache (D46 session
// limits and the role redirects), so its compute must exist and be wired.
if (!manifest.compute?.middleware) errors.push('no middleware compute: proxy.ts was not packaged');
if (!manifest.middleware?.preCache?.computeName) errors.push('the proxy is not wired before the cache');
for (const [name, compute] of Object.entries(manifest.compute ?? {})) {
  if (!String(compute.runtime).startsWith('NodeJs-24')) {
    errors.push(`compute "${name}" runs on ${compute.runtime}, not Node.js 24`);
  }
}
if (errors.length > 0) {
  console.error(`Amplify artifacts are not deployable (${path}):\n- ${errors.join('\n- ')}`);
  process.exit(1);
}
console.log(`Amplify artifacts ready: ${Object.keys(manifest.compute).join(', ')} compute.`);
EOF
