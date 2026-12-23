// Edge Function `check-csf` (M3). The logic lives in handler.ts (tested with
// `deno test`); this file only wires the Deno runtime, the structured logs and
// Sentry (B25, optional: SENTRY_DSN). verify_jwt is off (supabase/config.toml):
// pg_cron calls it with the dispatcher's secret.
import { observe } from '../_shared/observability.ts';
import { sentryReporter } from '../_shared/sentry.ts';
import { handleCheckCsf } from './handler.ts';

const env = (name: string) => Deno.env.get(name);

Deno.serve(
  observe(
    'check-csf',
    (request, log) =>
      handleCheckCsf(request, { env, fetch: (input, init) => fetch(input, init), log }),
    { env, reporter: await sentryReporter(env) },
  ),
);
