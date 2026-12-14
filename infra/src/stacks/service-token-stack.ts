import {
  Aspects,
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  Tags,
  type StackProps,
} from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import type { StageConfig } from '../config.js';
import type { StackFactory } from './types.js';

/**
 * The versions of the signing key (docs/release.md §7.13, rotation). Exactly
 * one signs; every version listed is trusted by PostgREST. To rotate:
 *
 *   1. add `{ version: 2, signing: false }` and deploy: PostgREST trusts both;
 *   2. move `signing: true` to version 2 and deploy: the functions sign with
 *      it (their cached tokens of version 1 live 10 minutes at most);
 *   3. after 15 minutes, remove version 1 and deploy: PostgREST stops trusting
 *      it and the key is scheduled for deletion (staging) or kept disabled
 *      until Mateo schedules it (production, RETAIN).
 */
export const SERVICE_TOKEN_KEYS: readonly ServiceTokenKeyVersion[] = [
  { version: 1, signing: true },
];

export interface ServiceTokenKeyVersion {
  readonly version: number;
  readonly signing: boolean;
}

export const SERVICE_TOKEN_STACK_ID = 'TransportServiceToken';

/** SSM parameters where PostgREST and the signing functions find the keys. */
export const SERVICE_TOKEN_PARAMETERS = {
  /** ARN of the key the functions sign with. */
  signingKeyArn: '/transport/service-token/signing-key-arn',
  /** ARNs of every key PostgREST trusts (comma separated, the signing one included). */
  verifyKeyArns: '/transport/service-token/verify-key-arns',
} as const;

/**
 * Only principals with this tag may sign with the keys: the key policy denies
 * kms:Sign to everyone else, whatever their IAM policies say (an
 * administrator, the deploy role, any other Lambda).
 */
export const SERVICE_TOKEN_SIGNER_TAG = { key: 'transport-service-token', value: 'sign' } as const;

/** RS256: what PostgREST verifies and the only algorithm the key policy allows. */
export const SERVICE_TOKEN_SIGNING_ALGORITHM = 'RSASSA_PKCS1_V1_5_SHA_256';

export interface ServiceTokenStackProps extends StackProps {
  readonly config: StageConfig;
  readonly keys?: readonly ServiceTokenKeyVersion[];
}

/**
 * The service credential of PostgREST on AWS (AWS13): asymmetric KMS keys
 * (RSA 2048, sign and verify) the Lambdas sign short service_role tokens with
 * (infra/functions/service-token/token.ts).
 *
 * Why KMS and not a secret or Cognito client credentials:
 *   - the private key never leaves KMS, so there is no secret to copy, log or
 *     rotate by hand, and every signature is a CloudTrail event;
 *   - PostgREST already trusts a JWKS (AWS8): the public key is one more
 *     entry, copied by the same custom resource;
 *   - Cognito client credentials need a user pool domain, a resource server,
 *     a client secret in Secrets Manager and a V3 pre token trigger for the
 *     `role` claim, and bill each token.
 *
 * Nothing here reaches the web or the app: they never get a key ARN, a
 * permission or a token.
 */
export class ServiceTokenStack extends Stack {
  readonly keys: Readonly<Record<number, kms.Key>>;
  readonly signingKey: kms.Key;

  constructor(scope: Construct, id: string, props: ServiceTokenStackProps) {
    super(scope, id, props);
    const versions = props.keys ?? SERVICE_TOKEN_KEYS;
    const signing = versions.filter((v) => v.signing);
    if (signing.length !== 1) throw new Error('Exactly one service token key must sign');
    if (new Set(versions.map((v) => v.version)).size !== versions.length) {
      throw new Error('Service token key versions must be unique');
    }
    const production = props.config.stage === 'production';

    const keys: Record<number, kms.Key> = {};
    for (const { version } of versions) {
      const key = new kms.Key(this, `SigningKeyV${version}`, {
        description: `Signs the service_role tokens of the Transport Lambdas for PostgREST (AWS13), version ${version}`,
        keySpec: kms.KeySpec.RSA_2048,
        keyUsage: kms.KeyUsage.SIGN_VERIFY,
        // Asymmetric keys cannot rotate automatically: SERVICE_TOKEN_KEYS.
        enableKeyRotation: false,
        alias: `alias/transport-service-token-v${version}`,
        removalPolicy: production ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
        pendingWindow: Duration.days(production ? 30 : 7),
      });
      key.addToResourcePolicy(
        new iam.PolicyStatement({
          sid: 'SignOnlyTaggedServiceTokenSigners',
          effect: iam.Effect.DENY,
          principals: [new iam.AnyPrincipal()],
          actions: ['kms:Sign'],
          resources: ['*'],
          conditions: {
            StringNotEquals: {
              [`aws:PrincipalTag/${SERVICE_TOKEN_SIGNER_TAG.key}`]: SERVICE_TOKEN_SIGNER_TAG.value,
            },
          },
        }),
      );
      key.addToResourcePolicy(
        new iam.PolicyStatement({
          sid: 'SignOnlyRs256',
          effect: iam.Effect.DENY,
          principals: [new iam.AnyPrincipal()],
          actions: ['kms:Sign'],
          resources: ['*'],
          conditions: {
            StringNotEquals: { 'kms:SigningAlgorithm': SERVICE_TOKEN_SIGNING_ALGORITHM },
          },
        }),
      );
      keys[version] = key;
    }
    this.keys = keys;
    const signingKey = keys[signing[0]?.version ?? -1];
    if (!signingKey) throw new Error('No signing key');
    this.signingKey = signingKey;

    new ssm.StringParameter(this, 'SigningKeyArnParameter', {
      parameterName: SERVICE_TOKEN_PARAMETERS.signingKeyArn,
      stringValue: signingKey.keyArn,
      description: 'KMS key the Lambdas sign PostgREST service tokens with (AWS13)',
    });
    new ssm.StringParameter(this, 'VerifyKeyArnsParameter', {
      parameterName: SERVICE_TOKEN_PARAMETERS.verifyKeyArns,
      stringValue: Object.values(keys)
        .map((key) => key.keyArn)
        .join(','),
      description: 'KMS keys whose public keys PostgREST trusts for service tokens (AWS13)',
    });
    new CfnOutput(this, 'SigningKeyArn', { value: signingKey.keyArn });
  }
}

/**
 * Lets a Lambda role sign service tokens (AWS13): kms:Sign on the signing key
 * only, RS256 only, and the tag the key policy asks for. Returns the key ARN
 * for SERVICE_TOKEN_KEY_ARN. The stack must deploy after TransportServiceToken
 * (dependOnServiceToken).
 */
export function grantServiceTokenSigning(role: iam.Role): string {
  const keyArn = ssm.StringParameter.valueForStringParameter(
    Stack.of(role),
    SERVICE_TOKEN_PARAMETERS.signingKeyArn,
  );
  role.addToPolicy(
    new iam.PolicyStatement({
      sid: 'SignServiceTokens',
      actions: ['kms:Sign'],
      resources: [keyArn],
      conditions: { StringEquals: { 'kms:SigningAlgorithm': SERVICE_TOKEN_SIGNING_ALGORITHM } },
    }),
  );
  Tags.of(role).add(SERVICE_TOKEN_SIGNER_TAG.key, SERVICE_TOKEN_SIGNER_TAG.value);
  return keyArn;
}

/**
 * Makes `stack` deploy after the named stacks of the app (whose SSM
 * parameters it reads). Added once every stack exists, before synthesis: the
 * registry creates them in the order of the export names.
 */
export function dependOnStacks(scope: Construct, stack: Stack, ids: readonly string[]): void {
  Aspects.of(stack).add({
    visit(node) {
      if (node !== stack) return;
      for (const id of ids) {
        const upstream = scope.node.tryFindChild(id);
        if (upstream instanceof Stack) stack.node.addDependency(upstream);
      }
    },
  });
}

/**
 * The SSM parameter with the URL of PostgREST on AWS (api-stack.ts,
 * API_PARAMETERS.url; a test checks they match). The signing functions read
 * it at run time (infra/functions/service-token/data-url.ts) instead of at
 * deploy time: the API stack deploys after them (AWS15 routes their URLs),
 * so a deploy-time reference would be a cycle.
 */
export const DATA_URL_PARAMETER = '/transport/api/url';

/** Lets a role read DATA_URL_PARAMETER, and nothing else of SSM. */
export function grantDataUrlRead(role: iam.Role): string {
  const stack = Stack.of(role);
  role.addToPolicy(
    new iam.PolicyStatement({
      sid: 'ReadDataApiUrl',
      actions: ['ssm:GetParameter'],
      resources: [
        stack.formatArn({
          service: 'ssm',
          resource: 'parameter',
          resourceName: DATA_URL_PARAMETER.slice(1),
        }),
      ],
    }),
  );
  return DATA_URL_PARAMETER;
}

/** AWS13 · Service credential for PostgREST. */
export const serviceTokenStacks: StackFactory = (scope, { config, env }) =>
  new ServiceTokenStack(scope, SERVICE_TOKEN_STACK_ID, {
    env,
    config,
    terminationProtection: config.stage === 'production',
    description:
      'Transport service credential: KMS keys that sign the service_role tokens of the Lambdas for PostgREST (AWS13)',
  });
