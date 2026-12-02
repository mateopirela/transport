import 'server-only';

const ORCHESTRATOR_JOB = 'transport-orchestrator';
const BLAXEL_API = 'https://api.blaxel.ai/v0';

let cachedToken: { value: string; expiresAt: number } | null = null;

async function blaxelToken(clientId: string, clientSecret: string): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt - 60_000) return cachedToken.value;
  const response = await fetch(`${BLAXEL_API}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Blaxel auth answered ${String(response.status)}`);
  const data = (await response.json()) as { access_token: string; expires_in: number };
  cachedToken = { value: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 };
  return cachedToken.value;
}

/**
 * Start an execution of the orchestrator job in Blaxel, which then runs the
 * whole pipeline for the request. Without BLAXEL_CLIENT_ID and
 * BLAXEL_CLIENT_SECRET it does nothing and the request stays pending (the
 * recovery job starts it later). Returns whether Blaxel accepted it.
 */
export async function startPipeline(requestId: string): Promise<boolean> {
  const clientId = process.env['BLAXEL_CLIENT_ID'];
  const clientSecret = process.env['BLAXEL_CLIENT_SECRET'];
  if (!clientId || !clientSecret) return false;
  const workspace = process.env['BLAXEL_WORKSPACE'] ?? 'mateo';
  const token = await blaxelToken(clientId, clientSecret);
  const response = await fetch(`${BLAXEL_API}/jobs/${ORCHESTRATOR_JOB}/executions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-blaxel-authorization': `Bearer ${token}`,
      'x-blaxel-workspace': workspace,
    },
    body: JSON.stringify({ tasks: [{ requestId }] }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Orchestrator job answered ${String(response.status)}`);
  return true;
}
