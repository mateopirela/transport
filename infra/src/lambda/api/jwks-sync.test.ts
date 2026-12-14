import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  createHandler,
  isCognitoIssuer,
  parseJwks,
  parseServiceKeyArns,
  serviceJwk,
  syncJwks,
  type KmsPublicKey,
  type CustomResourceEvent,
} from './jwks-sync.js';

const ISSUER = 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_AbC123xyz';
const N = 'u'.repeat(342);
const KEY = { kty: 'RSA', kid: 'k1', alg: 'RS256', use: 'sig', n: N, e: 'AQAB' };
const SECRET = 'arn:aws:secretsmanager:us-east-1:123456789012:secret:jwks-AbCdEf';

function event(overrides: Partial<CustomResourceEvent> = {}): CustomResourceEvent {
  return {
    RequestType: 'Create',
    ResponseURL: 'https://cloudformation-custom-resource-response-useast1.s3.amazonaws.com/x?sig=1',
    StackId: 'arn:aws:cloudformation:us-east-1:123456789012:stack/TransportApi/1',
    RequestId: 'req-1',
    LogicalResourceId: 'JwksSync',
    ResourceProperties: { Issuer: ISSUER, SecretArn: SECRET },
    ...overrides,
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('isCognitoIssuer', () => {
  it('accepts only a user pool of the region', () => {
    expect(isCognitoIssuer(ISSUER, 'us-east-1')).toBe(true);
    expect(isCognitoIssuer(ISSUER, 'us-west-2')).toBe(false);
    expect(isCognitoIssuer('https://evil.example/us-east-1_AbC', 'us-east-1')).toBe(false);
    expect(isCognitoIssuer(`${ISSUER}/../x`, 'us-east-1')).toBe(false);
    expect(
      isCognitoIssuer('http://cognito-idp.us-east-1.amazonaws.com/us-east-1_A', 'us-east-1'),
    ).toBe(false);
    expect(isCognitoIssuer(undefined, 'us-east-1')).toBe(false);
  });
});

describe('parseJwks', () => {
  it('keeps only the public parts of RSA signing keys', () => {
    expect(parseJwks({ keys: [{ ...KEY, extra: 'x' }] })).toEqual({ keys: [KEY] });
  });

  it('refuses anything PostgREST should not trust', () => {
    expect(() => parseJwks({})).toThrow(/keys array/u);
    expect(() => parseJwks({ keys: [] })).toThrow(/no keys/u);
    expect(() => parseJwks({ keys: [{ ...KEY, d: 'secret' }] })).toThrow(/private/u);
    expect(() => parseJwks({ keys: [{ ...KEY, kty: 'oct' }] })).toThrow(/RSA/u);
    expect(() => parseJwks({ keys: [{ ...KEY, alg: 'HS256' }] })).toThrow(/RS256/u);
    expect(() => parseJwks({ keys: [{ ...KEY, use: 'enc' }] })).toThrow(/signatures/u);
    expect(() => parseJwks({ keys: [{ ...KEY, kid: '' }] })).toThrow(/kid/u);
    expect(() => parseJwks({ keys: [{ ...KEY, n: 'short' }] })).toThrow(/modulus/u);
  });
});

describe('syncJwks', () => {
  it('downloads the JWKS of the issuer and stores it in the secret', async () => {
    const fetch = vi.fn(async () => json({ keys: [KEY] }));
    const putSecret = vi.fn(async () => undefined);
    const id = await syncJwks(event(), { region: 'us-east-1', fetch, putSecret });
    expect(id).toBe('jwks-JwksSync');
    expect(fetch).toHaveBeenCalledWith(
      `${ISSUER}/.well-known/jwks.json`,
      expect.objectContaining({ redirect: 'error' }),
    );
    expect(putSecret).toHaveBeenCalledWith(SECRET, JSON.stringify({ keys: [KEY] }));
  });

  it('never fetches an issuer that is not Cognito', async () => {
    const fetch = vi.fn(async () => json({ keys: [KEY] }));
    const putSecret = vi.fn(async () => undefined);
    await expect(
      syncJwks(
        event({ ResourceProperties: { Issuer: 'https://169.254.169.254/x', SecretArn: SECRET } }),
        {
          region: 'us-east-1',
          fetch,
          putSecret,
        },
      ),
    ).rejects.toThrow(/Cognito/u);
    expect(fetch).not.toHaveBeenCalled();
    expect(putSecret).not.toHaveBeenCalled();
  });

  it('keeps the old keys when the download fails', async () => {
    const putSecret = vi.fn(async () => undefined);
    await expect(
      syncJwks(event({ RequestType: 'Update', PhysicalResourceId: 'jwks-JwksSync' }), {
        region: 'us-east-1',
        fetch: async () => json({ message: 'nope' }, 500),
        putSecret,
      }),
    ).rejects.toThrow(/500/u);
    expect(putSecret).not.toHaveBeenCalled();
  });

  it('does nothing on delete', async () => {
    const fetch = vi.fn();
    const putSecret = vi.fn();
    await syncJwks(event({ RequestType: 'Delete', PhysicalResourceId: 'p1' }), {
      region: 'us-east-1',
      fetch,
      putSecret,
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(putSecret).not.toHaveBeenCalled();
  });
});

describe('service token keys (AWS13)', () => {
  const KEY_ARN = 'arn:aws:kms:us-east-1:123456789012:key/0b5c1e3a-1111-4222-8333-444455556666';
  const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kmsKey: KmsPublicKey = {
    publicKey: new Uint8Array(publicKey.export({ format: 'der', type: 'spki' })),
    keySpec: 'RSA_2048',
    keyUsage: 'SIGN_VERIFY',
    signingAlgorithms: ['RSASSA_PKCS1_V1_5_SHA_256', 'RSASSA_PSS_SHA_256'],
  };

  it('turns a KMS public key into the JWK the service tokens name', () => {
    const jwk = serviceJwk(KEY_ARN, kmsKey);
    const exported = publicKey.export({ format: 'jwk' });
    expect(jwk).toEqual({
      kty: 'RSA',
      kid: 'transport-service-0b5c1e3a-1111-4222-8333-444455556666',
      alg: 'RS256',
      use: 'sig',
      n: exported.n,
      e: exported.e,
    });
  });

  it('refuses keys that do not sign RS256', () => {
    expect(() => serviceJwk(KEY_ARN, { ...kmsKey, keyUsage: 'ENCRYPT_DECRYPT' })).toThrow();
    expect(() => serviceJwk(KEY_ARN, { ...kmsKey, keySpec: 'ECC_NIST_P256' })).toThrow();
    expect(() =>
      serviceJwk(KEY_ARN, { ...kmsKey, signingAlgorithms: ['RSASSA_PSS_SHA_256'] }),
    ).toThrow();
    expect(() => serviceJwk(KEY_ARN, { ...kmsKey, publicKey: undefined })).toThrow();
  });

  it('accepts only KMS keys of the region', () => {
    expect(parseServiceKeyArns(undefined, 'us-east-1')).toEqual([]);
    expect(
      parseServiceKeyArns(`${KEY_ARN}, ${KEY_ARN.replace('0b5c', '1b5c')}`, 'us-east-1'),
    ).toHaveLength(2);
    expect(() => parseServiceKeyArns(KEY_ARN, 'us-west-2')).toThrow();
    expect(() => parseServiceKeyArns('https://evil.example/key', 'us-east-1')).toThrow();
    expect(() => parseServiceKeyArns(['x'], 'us-east-1')).toThrow();
  });

  it('stores the Cognito keys and the service keys together', async () => {
    const putSecret = vi.fn(async () => undefined);
    const getPublicKey = vi.fn(async () => kmsKey);
    await syncJwks(
      event({ ResourceProperties: { Issuer: ISSUER, SecretArn: SECRET, ServiceKeyArns: KEY_ARN } }),
      { region: 'us-east-1', fetch: async () => json({ keys: [KEY] }), putSecret, getPublicKey },
    );
    expect(getPublicKey).toHaveBeenCalledWith(KEY_ARN);
    const stored = JSON.parse((putSecret.mock.calls[0] as unknown as [string, string])[1]) as {
      keys: { kid: string }[];
    };
    expect(stored.keys.map((key) => key.kid)).toEqual([
      'k1',
      'transport-service-0b5c1e3a-1111-4222-8333-444455556666',
    ]);
  });

  it('keeps the old keys when a service key cannot be read', async () => {
    const putSecret = vi.fn(async () => undefined);
    await expect(
      syncJwks(
        event({
          ResourceProperties: { Issuer: ISSUER, SecretArn: SECRET, ServiceKeyArns: KEY_ARN },
        }),
        {
          region: 'us-east-1',
          fetch: async () => json({ keys: [KEY] }),
          putSecret,
          getPublicKey: async () => Promise.reject(new Error('AccessDenied')),
        },
      ),
    ).rejects.toThrow('AccessDenied');
    expect(putSecret).not.toHaveBeenCalled();
  });
});

describe('handler', () => {
  it('answers CloudFormation with SUCCESS', async () => {
    const calls: { url: string; body: string }[] = [];
    const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith('/jwks.json')) return json({ keys: [KEY] });
      calls.push({ url: String(url), body: String(init?.body) });
      return new Response('', { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    await createHandler({ region: 'us-east-1', fetch, putSecret: async () => undefined })(event());
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0]?.body ?? '{}')).toMatchObject({
      Status: 'SUCCESS',
      PhysicalResourceId: 'jwks-JwksSync',
      RequestId: 'req-1',
    });
  });

  it('answers FAILED with only the error message', async () => {
    const bodies: string[] = [];
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith('/jwks.json'))
        return json({ keys: [{ ...KEY, d: 'private-part' }] });
      bodies.push(String(init?.body));
      return new Response('', { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    await createHandler({ region: 'us-east-1', fetch, putSecret: async () => undefined })(event());
    const answer = JSON.parse(bodies[0] ?? '{}') as { Status: string; Reason: string };
    expect(answer.Status).toBe('FAILED');
    expect(answer.Reason).toMatch(/private key/u);
    expect(answer.Reason).not.toContain('private-part');
    expect(JSON.stringify(error.mock.calls)).not.toContain('private-part');
    error.mockRestore();
  });
});
