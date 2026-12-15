import { webDataConfig } from '@/lib/data-backend';
import { parseFunctionRequest } from '@/lib/functions/requests';
import { isSameOriginJson, privateJson, readSmallJson } from '@/lib/http/browser-api';
import { createClient } from '@/lib/supabase/server';

/**
 * Calls one of the listed Edge Functions on Lambda for a Client Component
 * (AWS20), with the Cognito token of the httpOnly cookie, and answers with
 * the function's own status and JSON. Closed while data is on Supabase: the
 * browser calls Supabase itself then.
 */
export async function POST(request: Request): Promise<Response> {
  if (webDataConfig().backend !== 'aws') return privateJson({ error: 'not_found' }, 404);
  if (!isSameOriginJson(request.headers)) return privateJson({ error: 'forbidden' }, 403);
  const input = parseFunctionRequest(await readSmallJson(request));
  if (!input) return privateJson({ error: 'invalid_request' }, 400);
  const supabase = await createClient();
  if (!supabase) return privateJson({ error: 'not_configured' }, 503);
  const { data: auth } = await supabase.auth.getSession();
  if (!auth.session) return privateJson({ error: 'unauthorized' }, 401);

  const { data, error } = await supabase.functions.invoke<unknown>(input.name, {
    body: input.body,
  });
  if (!error) return privateJson(data);
  const answer = (error as { context?: unknown }).context;
  if (!(answer instanceof Response)) return privateJson({ error: 'unavailable' }, 502);
  return privateJson(await answer.json().catch(() => null), answer.status);
}
