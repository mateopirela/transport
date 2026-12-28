// Entry point of the storage-signer Lambda function (AWS6), behind a function
// URL. Configuration comes from the environment set by
// infra/src/stacks/storage-stack.ts; the data API keys from Secrets Manager.

import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import type { LambdaFunctionURLEvent, LambdaFunctionURLResult } from 'aws-lambda';
import { SSMClient } from '@aws-sdk/client-ssm';
import { createDataUrlSource, ssmParameterReader } from '../service-token/data-url.ts';
import { serviceTokenFromEnv } from '../service-token/kms.ts';
import {
  confirmObject,
  createS3Client,
  headObject,
  presignGet,
  presignPut,
  releaseObject,
  secretConfigLoader,
  uploadHeaders,
} from './aws.js';
import { handleRequest, type SignerDeps } from './core.js';
import {
  isFromEdge,
  ORIGIN_SECRET_HEADER,
  originSecretLoader,
  VIEWER_IP_HEADER,
} from '../edge/origin.js';

const region = process.env.AWS_REGION ?? 'us-east-1';
const bucket = process.env.FILES_BUCKET ?? '';
const secretArn = process.env.DATA_API_SECRET_ARN ?? '';

const s3 = createS3Client(region);
const secrets = new SecretsManagerClient({ region });
// AWS13: with `{ "dataBackend": "aws" }` in the secret, PostgREST on AWS and
// a service token signed in KMS instead of a stored key.
const loadSecret = secretConfigLoader(secrets, secretArn, {
  dataUrl: createDataUrlSource(
    process.env.DATA_URL_PARAMETER,
    ssmParameterReader(new SSMClient({ region })),
  ),
  serviceToken: serviceTokenFromEnv('storage-signer', process.env, region),
});
// AWS15: the signer answers only requests that came through the data API's
// CloudFront distribution and AWS WAF (`<DATA_URL>/functions/v1/storage-signer`).
const loadOriginSecret = originSecretLoader(
  async (id) => (await secrets.send(new GetSecretValueCommand({ SecretId: id }))).SecretString,
  process.env.ORIGIN_SECRET_ARN ?? '',
);

const deps: SignerDeps = {
  loadConfig: async () => (bucket && secretArn ? loadSecret() : null),
  fetch: globalThis.fetch.bind(globalThis),
  presignPut: (input) => presignPut(s3, bucket, input),
  presignGet: (input) => presignGet(s3, bucket, input),
  headObject: (key) => headObject(s3, bucket, key),
  confirmObject: (key) => confirmObject(s3, bucket, key),
  releaseObject: (key) => releaseObject(s3, bucket, key),
  uploadHeaders,
  // console.warn: the lint allows only warn and error; the line is a plain
  // JSON record in CloudWatch either way.
  log: (entry) => console.warn(JSON.stringify(entry)),
};

export async function handler(event: LambdaFunctionURLEvent): Promise<LambdaFunctionURLResult> {
  const headers: Record<string, string | undefined> = {};
  let origin: string | undefined;
  for (const [name, value] of Object.entries(event.headers ?? {})) {
    const key = name.toLowerCase();
    // The edge headers never reach the signer's logic.
    if (key === ORIGIN_SECRET_HEADER) origin = value;
    else if (key !== VIEWER_IP_HEADER) headers[key] = value;
  }
  if (!isFromEdge(origin, await loadOriginSecret())) {
    deps.log({ action: 'unknown', bucket: 'unknown', status: 403, reason: 'not_from_edge', ms: 0 });
    return {
      statusCode: 403,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ error: 'forbidden' }),
    };
  }
  const body =
    event.body === undefined
      ? null
      : event.isBase64Encoded
        ? Buffer.from(event.body, 'base64').toString('utf8')
        : event.body;
  return handleRequest({ method: event.requestContext.http.method, headers, body }, deps);
}
