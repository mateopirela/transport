// Wiring of an Edge Function handler on Lambda (AWS9): the real Secrets
// Manager client and process.env. The entries in ./entries call this; the
// logic is in runtime.ts and secrets.ts (tested without AWS).

import { SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { SSMClient } from '@aws-sdk/client-ssm';
import { createDataUrlSource, ssmParameterReader } from '../service-token/data-url.ts';
import { serviceTokenFromEnv } from '../service-token/kms.ts';
import { EDGE_FUNCTIONS } from './catalog.ts';
import { invitedAccountsFromEnv } from './cognito-accounts.ts';
import { callerVerifierFromEnv } from './cognito-caller.ts';
import { objectStoreFromEnv } from './files.ts';
import { createLambdaHandler, type EdgeHandler } from './runtime.ts';
import { createSecretsLoader, secretArnsFrom, secretsManagerReader } from './secrets.ts';

export function edgeLambda(
  name: string,
  handler: EdgeHandler,
  errorHeaders?: Record<string, string>,
): ReturnType<typeof createLambdaHandler> {
  const spec = EDGE_FUNCTIONS.find((candidate) => candidate.name === name);
  if (!spec) throw new Error(`${name} is not in EDGE_FUNCTIONS`);
  const region = process.env.AWS_REGION ?? 'us-east-1';
  const loadSecrets = createSecretsLoader(
    secretArnsFrom(process.env.FUNCTION_SECRET_ARNS),
    secretsManagerReader(new SecretsManagerClient({ region })),
    // console.warn: one JSON line in CloudWatch, like the structured logger.
    (msg, fields) => console.warn(JSON.stringify({ level: 'warn', service: name, msg, ...fields })),
  );
  return createLambdaHandler(handler, {
    name,
    kind: spec.kind,
    errorHeaders,
    loadSecrets,
    plainEnv: process.env,
    // AWS13: the service credential for PostgREST on AWS (DATA_BACKEND=aws).
    serviceToken: serviceTokenFromEnv(name, process.env, region),
    dataUrl: createDataUrlSource(
      process.env.DATA_URL_PARAMETER,
      ssmParameterReader(new SSMClient({ region })),
    ),
    // AWS14: the files bucket, only for the functions CDK gives FILES_BUCKET.
    files: objectStoreFromEnv(process.env, region),
    // AWS21: the Cognito session check, only for the functions CDK gives the pool.
    verifyCaller: callerVerifierFromEnv(process.env),
    // AWS22: the accounts of invited operators, only for redeem-invitation.
    ...(spec.managesInvitedAccounts
      ? { invitedAccounts: invitedAccountsFromEnv(process.env, region) }
      : {}),
  });
}
