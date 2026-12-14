import { constants, generateKeyPairSync, privateEncrypt, verify } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { kmsDigestSigner, serviceTokenFromEnv, SIGNING_ALGORITHM } from './kms.ts';
import { AWS_DATA_PLACEHOLDER_KEY, isAwsDataBackend, parseDataUrl } from './data-backend.ts';
import {
  createServiceTokenSource,
  decodePayload,
  isServiceToken,
  keyIdOf,
  kidOf,
  SERVICE_TOKEN_AUDIENCE,
  SERVICE_TOKEN_ISSUER,
  SERVICE_TOKEN_MIN_REMAINING_SECONDS,
  SERVICE_TOKEN_TTL_SECONDS,
  type DigestSigner,
} from './token.ts';

const KEY_ARN = 'arn:aws:kms:us-east-1:319698060311:key/0b5c1e3a-1111-4222-8333-444455556666';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

/** What KMS does with MessageType DIGEST and RSASSA_PKCS1_V1_5_SHA_256. */
const localSigner: DigestSigner = (digest) => {
  // PKCS#1 v1.5 over a precomputed SHA-256 digest: the DigestInfo prefix of
  // SHA-256 followed by the digest, signed without hashing again.
  const prefix = Buffer.from('3031300d060960864801650304020105000420', 'hex');
  return Promise.resolve(
    new Uint8Array(
      privateEncrypt(
        { key: privateKey, padding: constants.RSA_PKCS1_PADDING },
        Buffer.concat([prefix, Buffer.from(digest)]),
      ),
    ),
  );
};

function source(now: () => number, sign: DigestSigner = localSigner) {
  let id = 0;
  return createServiceTokenSource({
    keyArn: KEY_ARN,
    subject: 'dispatch-notifications',
    sign,
    now,
    randomId: () => `jti-${++id}`,
  });
}

describe('service token', () => {
  it('is an RS256 JWT that the public key verifies, with the claims PostgREST checks', async () => {
    const token = await source(() => 1_800_000_000_000)();
    const [header, payload, signature] = token.split('.') as [string, string, string];
    expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({
      alg: 'RS256',
      typ: 'JWT',
      kid: 'transport-service-0b5c1e3a-1111-4222-8333-444455556666',
    });
    expect(decodePayload(token)).toEqual({
      iss: SERVICE_TOKEN_ISSUER,
      aud: SERVICE_TOKEN_AUDIENCE,
      role: 'service_role',
      token_use: 'service',
      sub: 'dispatch-notifications',
      iat: 1_800_000_000,
      exp: 1_800_000_000 + SERVICE_TOKEN_TTL_SECONDS,
      jti: 'jti-1',
    });
    expect(SERVICE_TOKEN_TTL_SECONDS).toBeLessThanOrEqual(900);
    expect(
      verify(
        'sha256',
        Buffer.from(`${header}.${payload}`),
        publicKey,
        Buffer.from(signature, 'base64url'),
      ),
    ).toBe(true);
    // No user: auth.uid() is null for it.
    expect(decodePayload(token)).not.toHaveProperty('app_user_id');
  });

  it('reuses a token while it has enough life left, then mints a new one', async () => {
    let now = 1_800_000_000_000;
    const sign = vi.fn(localSigner);
    const next = source(() => now, sign);
    const first = await next();
    now += (SERVICE_TOKEN_TTL_SECONDS - SERVICE_TOKEN_MIN_REMAINING_SECONDS) * 1000;
    expect(await next()).toBe(first);
    now += 1000;
    const second = await next();
    expect(second).not.toBe(first);
    expect(sign).toHaveBeenCalledTimes(2);
    // Never past the longest function's timeout (300 s) with a reused token.
    expect(SERVICE_TOKEN_MIN_REMAINING_SECONDS).toBeGreaterThan(300);
  });

  it('shares one signature between concurrent callers and does not cache a failure', async () => {
    const sign = vi
      .fn<DigestSigner>()
      .mockRejectedValueOnce(new Error('AccessDeniedException'))
      .mockImplementation(localSigner);
    const next = source(() => 1_800_000_000_000, sign);
    await expect(next()).rejects.toThrow('AccessDeniedException');
    const [a, b] = await Promise.all([next(), next()]);
    expect(a).toBe(b);
    expect(sign).toHaveBeenCalledTimes(2);
  });

  it('refuses a signature shorter than RSA 2048', async () => {
    const next = source(
      () => 0,
      () => Promise.resolve(new Uint8Array(32)),
    );
    await expect(next()).rejects.toThrow('RSA 2048');
  });

  it('accepts only KMS key ARNs and simple subjects', () => {
    expect(keyIdOf(KEY_ARN)).toBe('0b5c1e3a-1111-4222-8333-444455556666');
    expect(keyIdOf('arn:aws:kms:us-east-1:319698060311:alias/transport')).toBeNull();
    expect(keyIdOf('arn:aws:iam::319698060311:role/x')).toBeNull();
    expect(() => kidOf('nope')).toThrow();
    expect(() =>
      createServiceTokenSource({ keyArn: KEY_ARN, subject: 'Bad Subject', sign: localSigner }),
    ).toThrow();
  });

  it('recognizes a service token or any token asking for service_role', async () => {
    const token = await source(() => 0)();
    expect(isServiceToken(token)).toBe(true);
    const supabaseServiceKey = `e30.${Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url')}.x`;
    expect(isServiceToken(supabaseServiceKey)).toBe(true);
    const user = `e30.${Buffer.from(JSON.stringify({ role: 'authenticated', token_use: 'access' })).toString('base64url')}.x`;
    expect(isServiceToken(user)).toBe(false);
    expect(isServiceToken('not-a-jwt')).toBe(false);
  });
});

describe('KMS signer', () => {
  it('signs the digest with RSASSA_PKCS1_V1_5_SHA_256 on the given key', async () => {
    const send = vi.fn().mockResolvedValue({ Signature: new Uint8Array(256) });
    const signer = kmsDigestSigner({ send } as never, KEY_ARN);
    await signer(new Uint8Array(32));
    const command = send.mock.calls[0]?.[0] as { input: Record<string, unknown> };
    expect(command.input).toMatchObject({
      KeyId: KEY_ARN,
      MessageType: 'DIGEST',
      SigningAlgorithm: SIGNING_ALGORITHM,
    });
  });

  it('has no credential without a KMS key ARN in SERVICE_TOKEN_KEY_ARN', () => {
    expect(serviceTokenFromEnv('x', {}, 'us-east-1')).toBeUndefined();
    expect(
      serviceTokenFromEnv('x', { SERVICE_TOKEN_KEY_ARN: 'secret' }, 'us-east-1'),
    ).toBeUndefined();
    expect(serviceTokenFromEnv('x', { SERVICE_TOKEN_KEY_ARN: KEY_ARN }, 'us-east-1')).toBeTypeOf(
      'function',
    );
  });
});

describe('data backend of the functions', () => {
  it('is AWS only when DATA_BACKEND says aws', () => {
    expect(isAwsDataBackend(' AWS ')).toBe(true);
    expect(isAwsDataBackend(undefined)).toBe(false);
    expect(isAwsDataBackend('supabase')).toBe(false);
    expect(isAwsDataBackend('aws2')).toBe(false);
  });

  it('takes DATA_URL only as a plain https origin', () => {
    expect(parseDataUrl('https://d111.cloudfront.net')).toBe('https://d111.cloudfront.net');
    expect(parseDataUrl('https://d111.cloudfront.net/')).toBe('https://d111.cloudfront.net');
    expect(parseDataUrl('http://d111.cloudfront.net')).toBeNull();
    expect(parseDataUrl('https://user:pw@d111.cloudfront.net')).toBeNull();
    expect(parseDataUrl('https://d111.cloudfront.net/rest/v1')).toBeNull();
    expect(parseDataUrl('')).toBeNull();
    expect(AWS_DATA_PLACEHOLDER_KEY).not.toContain('.');
  });
});

describe('DATA_URL from SSM (AWS13)', () => {
  it('reads the parameter once every five minutes and never caches a failure', async () => {
    const { createDataUrlSource, DATA_URL_TTL_MS } = await import('./data-url.ts');
    let now = 0;
    const read = vi
      .fn<(name: string) => Promise<string | undefined>>()
      .mockRejectedValueOnce(new Error('AccessDenied'))
      .mockResolvedValueOnce(undefined)
      .mockResolvedValue('https://d111.cloudfront.net');
    const source = createDataUrlSource('/transport/api/url', read, () => now);
    expect(await source()).toBeUndefined();
    expect(await source()).toBeUndefined();
    expect(await source()).toBe('https://d111.cloudfront.net');
    now += DATA_URL_TTL_MS - 1;
    expect(await source()).toBe('https://d111.cloudfront.net');
    expect(read).toHaveBeenCalledTimes(3);
    expect(read).toHaveBeenCalledWith('/transport/api/url');
    expect(await createDataUrlSource(undefined, read)()).toBeUndefined();
  });
});
