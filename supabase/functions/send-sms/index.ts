// Edge Function `send-sms` (W1, D15-E4), optional. The logic lives in
// handler.ts (tested with `deno test`); this file only wires the Deno
// runtime, the structured logs and Sentry (B25, optional: SENTRY_DSN).
// verify_jwt is off (supabase/config.toml): Supabase Auth signs the request.
import { observe } from '../_shared/observability.ts';
import { sentryReporter } from '../_shared/sentry.ts';
import { handleSendSms } from './handler.ts';

const env = (name: string) => Deno.env.get(name);

Deno.serve(
  observe(
    'send-sms',
    (request, log) =>
      handleSendSms(request, { env, fetch: (input, init) => fetch(input, init), log }),
    { env, reporter: await sentryReporter(env) },
  ),
);
