import { describe, expect, it, vi } from 'vitest';
import { uploadHeaders } from './aws.js';
import {
  bearerToken,
  contentDisposition,
  handleRequest,
  isValidPath,
  MAX_UPLOAD_BYTES,
  safeDownloadName,
  type DataApiConfig,
  type SignerDeps,
  type SignerRequest,
  type StoredObject,
} from './core.js';

const USER = 'a8700000-0000-4000-8000-000000000001';
const OTHER = 'a8700000-0000-4000-8000-000000000002';
const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.c2lnbmF0dXJl';
const PATH =
  'c8700000-0000-4000-8000-00000000000a/company/c8700000-0000-4000-8000-00000000000a/11111111-1111-4111-8111-111111111111.pdf';
const CONFIG: DataApiConfig = {
  dataApiUrl: 'https://project.example.test/rest/v1',
  anonKey: 'anon-key',
  serviceRoleKey: 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.c2VydmljZQ',
};

interface Call {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function harness(options: {
  access?: { status?: number; result?: string; userId?: string | null };
  register?: { status?: number; body?: unknown };
  stored?: StoredObject | null;
  config?: DataApiConfig | null;
}) {
  const calls: Call[] = [];
  const logs: Record<string, unknown>[] = [];
  const fetchFake = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: String(url),
      headers: init?.headers as Record<string, string>,
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    };
    calls.push(call);
    if (call.url.endsWith('/rpc/storage_object_access')) {
      const access = options.access ?? {};
      const status = access.status ?? 200;
      const body =
        status === 200
          ? {
              result: access.result ?? 'allowed',
              user_id: access.userId === undefined ? USER : access.userId,
            }
          : { message: 'JWT expired' };
      return new Response(JSON.stringify(body), { status });
    }
    const register = options.register ?? {};
    return new Response(JSON.stringify(register.body ?? 'registered'), {
      status: register.status ?? 200,
    });
  });
  const deps: SignerDeps = {
    loadConfig: async () => (options.config === undefined ? CONFIG : options.config),
    fetch: fetchFake as unknown as typeof fetch,
    presignPut: vi.fn(async (input) => `https://s3.example.test/put/${input.key}`),
    presignGet: vi.fn(
      async (input) => `https://s3.example.test/get/${input.key}?t=${input.expiresIn}`,
    ),
    headObject: vi.fn(async () =>
      options.stored === undefined
        ? { size: 1000, contentType: 'application/pdf', etag: 'etag', owner: USER }
        : options.stored,
    ),
    confirmObject: vi.fn(async () => undefined),
    releaseObject: vi.fn(async () => undefined),
    uploadHeaders,
    log: (entry) => logs.push(entry),
  };
  return { deps, calls, logs };
}

function request(
  body: Record<string, unknown> | string,
  token: string | null = TOKEN,
): SignerRequest {
  return {
    method: 'POST',
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body: typeof body === 'string' ? body : JSON.stringify(body),
  };
}

const upload = {
  action: 'upload',
  bucket: 'documents',
  path: PATH,
  contentType: 'application/pdf',
  size: 1000,
};
const confirm = { action: 'confirm', bucket: 'documents', path: PATH };
const download = { action: 'download', bucket: 'documents', path: PATH, expiresIn: 60 };

describe('storage signer: requests it refuses before asking Postgres', () => {
  it('needs POST and a bearer token shaped like a JWT', async () => {
    const { deps, calls } = harness({});
    expect((await handleRequest({ ...request(upload), method: 'GET' }, deps)).statusCode).toBe(405);
    expect((await handleRequest(request(upload, null), deps)).statusCode).toBe(401);
    expect((await handleRequest(request(upload, 'not-a-jwt'), deps)).statusCode).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('refuses unknown buckets, unsafe paths and bad upload fields', async () => {
    const { deps, calls } = harness({});
    const bad = [
      { ...upload, bucket: 'avatars' },
      { ...upload, path: '../etc/passwd' },
      { ...upload, path: 'a//b.pdf' },
      { ...upload, path: '/a.pdf' },
      { ...upload, path: 'a/' },
      { ...upload, contentType: 'text/html; charset=utf-8' },
      { ...upload, size: 0 },
      { ...upload, size: MAX_UPLOAD_BYTES + 1 },
      { ...upload, size: 1.5 },
      { ...download, expiresIn: 301 },
      { ...download, expiresIn: 0 },
      { ...download, download: '' },
      { ...upload, action: 'delete' },
    ];
    for (const body of bad) {
      expect((await handleRequest(request(body), deps)).statusCode, JSON.stringify(body)).toBe(400);
    }
    expect((await handleRequest(request('{not json'), deps)).statusCode).toBe(400);
    expect((await handleRequest(request('x'.repeat(5000)), deps)).statusCode).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('answers 503 until the data API secret is filled in', async () => {
    const { deps, calls } = harness({ config: null });
    expect((await handleRequest(request(upload), deps)).statusCode).toBe(503);
    expect(calls).toHaveLength(0);
  });

  it('never accepts the service role key as a user token', async () => {
    const { deps, calls } = harness({});
    expect((await handleRequest(request(download, CONFIG.serviceRoleKey), deps)).statusCode).toBe(
      401,
    );
    expect(calls).toHaveLength(0);
  });

  it('never accepts any service token as a user token (AWS13)', async () => {
    const { deps, calls } = harness({});
    const claims = (value: Record<string, unknown>) =>
      `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify(value)).toString('base64url')}.c2ln`;
    for (const token of [
      claims({ iss: 'transport-service', role: 'service_role', token_use: 'service' }),
      claims({ role: 'service_role' }),
      claims({ token_use: 'service', role: 'authenticated' }),
    ]) {
      expect((await handleRequest(request(download, token), deps)).statusCode).toBe(401);
    }
    expect(calls).toHaveLength(0);
  });
});

describe('storage signer: Postgres decides', () => {
  it('asks storage_object_access with the user token and the anon key', async () => {
    const { deps, calls } = harness({});
    const response = await handleRequest(request(download), deps);
    expect(response.statusCode).toBe(200);
    expect(calls[0]?.url).toBe('https://project.example.test/rest/v1/rpc/storage_object_access');
    expect(calls[0]?.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(calls[0]?.headers.apikey).toBe('anon-key');
    expect(calls[0]?.body).toEqual({ p_bucket: 'documents', p_name: PATH, p_operation: 'read' });
    expect(JSON.parse(response.body)).toEqual({
      signedUrl: `https://s3.example.test/get/documents/${PATH}?t=60`,
    });
  });

  it('turns a token PostgREST rejects into 401 and signs nothing', async () => {
    for (const status of [401, 403]) {
      const { deps } = harness({ access: { status } });
      expect((await handleRequest(request(upload), deps)).statusCode).toBe(401);
      expect(deps.presignPut).not.toHaveBeenCalled();
    }
  });

  it('fails closed when the RPC answer is unexpected', async () => {
    for (const access of [
      { status: 500 },
      { result: 'maybe' },
      { result: 'allowed', userId: null },
      { result: 'allowed', userId: 'x' },
    ]) {
      const { deps } = harness({ access });
      const response = await handleRequest(request(upload), deps);
      expect(response.statusCode, JSON.stringify(access)).toBe(502);
      expect(deps.presignPut).not.toHaveBeenCalled();
    }
  });

  it('reads: denied and missing are the same 404', async () => {
    const { deps } = harness({ access: { result: 'denied', userId: USER } });
    expect((await handleRequest(request(download), deps)).statusCode).toBe(404);
    expect(deps.presignGet).not.toHaveBeenCalled();
  });

  it('uploads: signs only when allowed, with the caller as owner', async () => {
    const { deps } = harness({});
    const response = await handleRequest(request(upload), deps);
    expect(response.statusCode).toBe(200);
    expect(deps.presignPut).toHaveBeenCalledWith({
      key: `documents/${PATH}`,
      contentType: 'application/pdf',
      size: 1000,
      owner: USER,
      expiresIn: 300,
    });
    expect(JSON.parse(response.body).headers).toEqual({
      'Content-Type': 'application/pdf',
      'If-None-Match': '*',
      'x-amz-tagging': 'transport-upload=pending',
    });

    const denied = harness({ access: { result: 'denied', userId: USER } });
    expect((await handleRequest(request(upload), denied.deps)).statusCode).toBe(403);
    const exists = harness({ access: { result: 'exists' } });
    expect((await handleRequest(request(upload), exists.deps)).statusCode).toBe(409);
    expect(denied.deps.presignPut).not.toHaveBeenCalled();
    expect(exists.deps.presignPut).not.toHaveBeenCalled();
  });
});

describe('storage signer: confirm creates the row only for a file that arrived', () => {
  it('registers with the service role what HeadObject found', async () => {
    const { deps, calls } = harness({});
    const response = await handleRequest(request(confirm), deps);
    expect(response.statusCode).toBe(200);
    expect(calls[0]?.body.p_operation).toBe('upload');
    const register = calls[1];
    expect(register?.url).toBe(
      'https://project.example.test/rest/v1/rpc/storage_register_object_service',
    );
    expect(register?.headers.Authorization).toBe(`Bearer ${CONFIG.serviceRoleKey}`);
    expect(register?.headers.apikey).toBe(CONFIG.serviceRoleKey);
    expect(register?.body).toEqual({
      p_bucket: 'documents',
      p_name: PATH,
      p_owner: USER,
      p_size: 1000,
      p_mimetype: 'application/pdf',
      p_etag: 'etag',
    });
  });

  it('removes the pending tag before the row exists (AWS14)', async () => {
    const { deps } = harness({});
    let taggedBeforeRow = false;
    (deps.confirmObject as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      taggedBeforeRow = (deps.fetch as ReturnType<typeof vi.fn>).mock.calls.length === 1;
    });
    expect((await handleRequest(request(confirm), deps)).statusCode).toBe(200);
    expect(deps.confirmObject).toHaveBeenCalledWith(`documents/${PATH}`);
    expect(taggedBeforeRow).toBe(true);
    expect(deps.releaseObject).not.toHaveBeenCalled();
  });

  it('is idempotent for the same uploader (exists) and never releases that file', async () => {
    const { deps } = harness({ access: { result: 'exists' }, register: { body: 'exists' } });
    expect((await handleRequest(request(confirm), deps)).statusCode).toBe(200);
    expect(deps.releaseObject).not.toHaveBeenCalled();
  });

  it('puts the pending tag back only when the database refused the file', async () => {
    const refused = harness({ register: { body: 'too_large' } });
    await handleRequest(request(confirm), refused.deps);
    expect(refused.deps.releaseObject).toHaveBeenCalledWith(`documents/${PATH}`);
    // Already registered, and the bucket's limit was lowered since: kept.
    const registered = harness({ access: { result: 'exists' }, register: { body: 'too_large' } });
    await handleRequest(request(confirm), registered.deps);
    expect(registered.deps.releaseObject).not.toHaveBeenCalled();
    // An unclear failure may have made the row: the file is kept.
    for (const register of [{ status: 500, body: { message: 'boom' } }, { body: 'something' }]) {
      const unclear = harness({ register });
      await handleRequest(request(confirm), unclear.deps);
      expect(unclear.deps.releaseObject).not.toHaveBeenCalled();
    }
  });

  it('never registers a file whose tag could not be removed', async () => {
    const { deps, calls } = harness({});
    (deps.confirmObject as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('AccessDenied'));
    expect((await handleRequest(request(confirm), deps)).statusCode).toBe(502);
    expect(calls).toHaveLength(1);
  });

  it('refuses a file that is not in S3, or that someone else uploaded', async () => {
    const missing = harness({ stored: null });
    expect((await handleRequest(request(confirm), missing.deps)).statusCode).toBe(404);
    const other = harness({
      stored: { size: 1, contentType: 'application/pdf', etag: 'e', owner: OTHER },
    });
    expect((await handleRequest(request(confirm), other.deps)).statusCode).toBe(403);
    const noOwner = harness({
      stored: { size: 1, contentType: 'application/pdf', etag: 'e', owner: null },
    });
    expect((await handleRequest(request(confirm), noOwner.deps)).statusCode).toBe(403);
    for (const h of [missing, other, noOwner]) expect(h.calls).toHaveLength(1);
  });

  it('refuses a caller who may not upload there, before looking at S3', async () => {
    const { deps, calls } = harness({ access: { result: 'denied', userId: USER } });
    expect((await handleRequest(request(confirm), deps)).statusCode).toBe(403);
    expect(deps.headObject).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
  });

  it('passes on the bucket limits and fails closed on errors', async () => {
    const cases: [{ status?: number; body?: unknown }, number][] = [
      [{ body: 'too_large' }, 413],
      [{ body: 'type_not_allowed' }, 415],
      [{ body: 'something_else' }, 502],
      [{ status: 403, body: { message: 'permission denied' } }, 403],
      [{ status: 500, body: { message: 'boom' } }, 502],
    ];
    for (const [register, status] of cases) {
      const { deps } = harness({ register });
      expect(
        (await handleRequest(request(confirm), deps)).statusCode,
        JSON.stringify(register),
      ).toBe(status);
    }
  });
});

describe('storage signer: logs', () => {
  it('never logs the token, keys, paths or URLs', async () => {
    const { deps, logs } = harness({});
    await handleRequest(request(upload), deps);
    await handleRequest(request(confirm), deps);
    await handleRequest(request(download), deps);
    const text = JSON.stringify(logs);
    for (const secret of [TOKEN, CONFIG.serviceRoleKey, CONFIG.anonKey, PATH, 's3.example.test']) {
      expect(text).not.toContain(secret);
    }
    expect(logs.map((l) => l.action)).toEqual(['upload', 'confirm', 'download']);
  });
});

describe('storage signer: helpers', () => {
  it('validates paths', () => {
    expect(isValidPath(PATH)).toBe(true);
    expect(isValidPath('a/../b')).toBe(false);
    expect(isValidPath('a b.pdf')).toBe(false);
    expect(isValidPath(42)).toBe(false);
  });

  it('extracts bearer tokens', () => {
    expect(bearerToken(`Bearer ${TOKEN}`)).toBe(TOKEN);
    expect(bearerToken(`Basic ${TOKEN}`)).toBeNull();
    expect(bearerToken(`Bearer ${TOKEN} extra`)).toBeNull();
    expect(bearerToken(`Bearer ${'a'.repeat(9000)}.b.c`)).toBeNull();
  });

  it('builds a safe Content-Disposition', () => {
    expect(safeDownloadName('fac"tura;\r\n/..\\.pdf')).toBe('factura...pdf');
    expect(contentDisposition('Factura ñ.pdf')).toBe(
      `attachment; filename="Factura _.pdf"; filename*=UTF-8''Factura%20%C3%B1.pdf`,
    );
  });
});
