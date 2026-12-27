// Where PostgREST on AWS is, for the functions that sign service tokens
// (AWS13). The URL is the SSM parameter of the API stack (/transport/api/url,
// AWS8). It is read at run time and not passed by CloudFormation because the
// API stack deploys after these functions (AWS15 routes their URLs through
// its distribution). The parameter is written only by CDK; the role may read
// that parameter and nothing else of SSM (grantDataUrlRead).

import { GetParameterCommand, type SSMClient } from '@aws-sdk/client-ssm';

export const DATA_URL_TTL_MS = 5 * 60 * 1000;

export type ParameterReader = (name: string) => Promise<string | undefined>;

export function ssmParameterReader(client: Pick<SSMClient, 'send'>): ParameterReader {
  return async (name) => {
    const answer = await client.send(new GetParameterCommand({ Name: name }));
    return answer.Parameter?.Value;
  };
}

/**
 * The URL with a five-minute cache. A failed or empty read is not cached
 * and answers undefined (the function then answers `not_configured`).
 */
export function createDataUrlSource(
  parameterName: string | undefined,
  read: ParameterReader,
  now: () => number = Date.now,
): () => Promise<string | undefined> {
  let cached: { value: string; at: number } | null = null;
  return async () => {
    if (!parameterName?.startsWith('/')) return undefined;
    if (cached && now() - cached.at < DATA_URL_TTL_MS) return cached.value;
    try {
      const value = await read(parameterName);
      if (!value) return undefined;
      cached = { value, at: now() };
      return value;
    } catch {
      return undefined;
    }
  };
}
