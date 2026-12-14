// Entry point of the realtime-authorizer Lambda function (AWS10): the
// AWS_LAMBDA authorizer of the AppSync Events API (realtime-stack.ts).
// DATA_URL is the public URL of PostgREST on AWS (AWS8); nothing here is
// secret.

import { authorize, parseDataUrl, type AuthorizerEvent, type AuthorizerResult } from './core.js';

const dataUrl = parseDataUrl(process.env.DATA_URL);

export async function handler(event: AuthorizerEvent): Promise<AuthorizerResult> {
  if (!dataUrl) {
    console.error(JSON.stringify({ authorized: false, reason: 'data_url_not_configured' }));
    return { isAuthorized: false, ttlOverride: 0 };
  }
  return authorize(event, {
    dataUrl,
    fetch: globalThis.fetch.bind(globalThis),
    now: () => Date.now() / 1000,
    // console.warn: the lint allows only warn and error; the line is a plain
    // JSON record in CloudWatch either way.
    log: (entry) => console.warn(JSON.stringify(entry)),
  });
}
