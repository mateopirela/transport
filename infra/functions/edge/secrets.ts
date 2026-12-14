// Secrets of the Edge Functions on Lambda (AWS9): what Supabase keeps as
// Edge Function secrets, AWS keeps in Secrets Manager (D60). Each function
// reads two secrets, both JSON objects of NAME: value:
//
//   * the shared data API secret (SUPABASE_URL, SUPABASE_ANON_KEY,
//     SUPABASE_SERVICE_ROLE_KEY), the same for every function;
//   * its own secret (its provider keys and settings, e.g. CFDI_API_KEY).
//
// Their ARNs come in FUNCTION_SECRET_ARNS (comma separated, later ones win).
// Values are cached for five minutes, so a change applies without a deploy.
// Nothing about the values is ever logged: only which secret failed and why.

import { GetSecretValueCommand, type SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

export const SECRET_TTL_MS = 5 * 60 * 1000;

/** Names a secret may set: environment variable style. */
const NAME = /^[A-Z][A-Z0-9_]{0,127}$/u;

export type SecretReader = (secretId: string) => Promise<string | undefined>;
export type WarnLog = (message: string, fields: Record<string, unknown>) => void;

/** Only `NAME: "string"` pairs are kept; anything else in the JSON is ignored. */
export function parseSecretObject(text: string | undefined): Record<string, string> | null {
  if (text === undefined) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const values: Record<string, string> = {};
  for (const [name, value] of Object.entries(parsed)) {
    if (NAME.test(name) && typeof value === 'string') values[name] = value;
  }
  return values;
}

export function secretArnsFrom(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((arn) => arn.trim())
    .filter((arn) => arn !== '');
}

export function secretsManagerReader(client: SecretsManagerClient): SecretReader {
  return async (secretId) => {
    const answer = await client.send(new GetSecretValueCommand({ SecretId: secretId }));
    return answer.SecretString;
  };
}

/**
 * Loader of the merged secrets with a cache. A secret that cannot be read or
 * is not a JSON object is left out (and logged by its position, not its
 * value); the handler then answers `not_configured` instead of the function
 * crashing. A failed read is retried on the next invocation.
 */
export function createSecretsLoader(
  arns: readonly string[],
  read: SecretReader,
  warn: WarnLog,
  now: () => number = Date.now,
): () => Promise<Record<string, string>> {
  let cached: { values: Record<string, string>; at: number } | null = null;
  return async () => {
    if (cached && now() - cached.at < SECRET_TTL_MS) return cached.values;
    const merged: Record<string, string> = {};
    let complete = true;
    for (const [index, arn] of arns.entries()) {
      try {
        const values = parseSecretObject(await read(arn));
        if (values === null) {
          complete = false;
          warn('secret is not a JSON object', { secret: index });
          continue;
        }
        Object.assign(merged, values);
      } catch (error) {
        complete = false;
        warn('secret could not be read', {
          secret: index,
          error: error instanceof Error ? error.name : 'Error',
        });
      }
    }
    if (complete) cached = { values: merged, at: now() };
    return merged;
  };
}
