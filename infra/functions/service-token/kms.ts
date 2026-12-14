// KMS side of the service credential (AWS13): signs the digest of a token
// with the asymmetric key. The private key never leaves KMS; the role of the
// function needs kms:Sign on this key and the tag the key policy asks for
// (infra/src/stacks/service-token-stack.ts).

import { KMSClient, SignCommand } from '@aws-sdk/client-kms';
import {
  createServiceTokenSource,
  keyIdOf,
  type DigestSigner,
} from './token.ts';

export const SIGNING_ALGORITHM = 'RSASSA_PKCS1_V1_5_SHA_256';

export function kmsDigestSigner(client: Pick<KMSClient, 'send'>, keyArn: string): DigestSigner {
  return async (digest) => {
    const answer = await client.send(
      new SignCommand({
        KeyId: keyArn,
        Message: digest,
        MessageType: 'DIGEST',
        SigningAlgorithm: SIGNING_ALGORITHM,
      }),
    );
    if (!answer.Signature) throw new Error('KMS returned no signature');
    return answer.Signature;
  };
}

/**
 * The token source of a Lambda function, from SERVICE_TOKEN_KEY_ARN (set by
 * CDK, never by a secret). Undefined when the variable is missing or is not
 * a KMS key ARN: the function then has no service credential on AWS and
 * answers `not_configured` there.
 */
export function serviceTokenFromEnv(
  subject: string,
  env: Readonly<Record<string, string | undefined>>,
  region: string,
): (() => Promise<string>) | undefined {
  const keyArn = env.SERVICE_TOKEN_KEY_ARN ?? '';
  if (!keyIdOf(keyArn)) return undefined;
  const client = new KMSClient({ region });
  return createServiceTokenSource({ keyArn, subject, sign: kmsDigestSigner(client, keyArn) });
}
