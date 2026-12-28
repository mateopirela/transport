// Entry point of the realtime-publisher Lambda function (AWS10). Postgres
// invokes it with aws_lambda (asynchronously); EVENT_API_HTTP_DOMAIN comes
// from realtime-stack.ts and the credentials are the function's own role,
// which may only publish to the Event API.

import { publish, type PublishResult } from './core.js';

const httpDomain = process.env.EVENT_API_HTTP_DOMAIN ?? '';
const region = process.env.AWS_REGION ?? 'us-east-1';

export async function handler(event: unknown): Promise<PublishResult> {
  return publish(event, {
    httpDomain,
    region,
    // The Lambda runtime puts the role's temporary credentials in the environment.
    credentials: () =>
      Promise.resolve({
        accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? '',
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? '',
        sessionToken: process.env.AWS_SESSION_TOKEN,
      }),
    fetch: globalThis.fetch.bind(globalThis),
    log: (entry) => console.warn(JSON.stringify(entry)),
  });
}
