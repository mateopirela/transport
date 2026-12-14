// Entry point of the storage-signer Lambda function (AWS6), behind a function
// URL. Configuration comes from the environment set by
// infra/src/stacks/storage-stack.ts; the data API keys from Secrets Manager.

import { SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import type { LambdaFunctionURLEvent, LambdaFunctionURLResult } from 'aws-lambda';
import { createS3Client, headObject, presignGet, presignPut, secretConfigLoader } from './aws.js';
import { handleRequest, type SignerDeps } from './core.js';

const region = process.env.AWS_REGION ?? 'us-east-1';
const bucket = process.env.FILES_BUCKET ?? '';
const secretArn = process.env.DATA_API_SECRET_ARN ?? '';

const s3 = createS3Client(region);
const loadSecret = secretConfigLoader(new SecretsManagerClient({ region }), secretArn);

const deps: SignerDeps = {
  loadConfig: async () => (bucket && secretArn ? loadSecret() : null),
  fetch: globalThis.fetch.bind(globalThis),
  presignPut: (input) => presignPut(s3, bucket, input),
  presignGet: (input) => presignGet(s3, bucket, input),
  headObject: (key) => headObject(s3, bucket, key),
  // console.warn: the lint allows only warn and error; the line is a plain
  // JSON record in CloudWatch either way.
  log: (entry) => console.warn(JSON.stringify(entry)),
};

export async function handler(event: LambdaFunctionURLEvent): Promise<LambdaFunctionURLResult> {
  const headers: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(event.headers ?? {}))
    headers[name.toLowerCase()] = value;
  const body =
    event.body === undefined
      ? null
      : event.isBase64Encoded
        ? Buffer.from(event.body, 'base64').toString('utf8')
        : event.body;
  return handleRequest({ method: event.requestContext.http.method, headers, body }, deps);
}
