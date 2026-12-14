import { describe, expect, it, vi } from 'vitest';
import {
  createHandler,
  isCognitoIssuer,
  parseJwks,
  syncJwks,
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
