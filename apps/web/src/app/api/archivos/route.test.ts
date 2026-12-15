import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ token: 'cognito-access' as string | null }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: () =>
    Promise.resolve({
      auth: {
        getSession: () =>
          Promise.resolve({
            data: { session: session.token ? { access_token: session.token } : null },
          }),
      },
    }),
}));

import { browserFileStorage } from '@/lib/files/browser';

import { POST } from './route';

const SIGNER = 'https://d1.cloudfront.net/functions/v1/storage-signer';
const S3 = 'https://files.s3.us-east-1.amazonaws.com/trip-documents/x?X-Amz-Signature=s';
const ID = '00000000-0000-4000-8000-000000000001';
const FILE = '00000000-0000-4000-8000-000000000002';
const upload = {
  action: 'upload',
  bucket: 'trip-documents',
  path: `${ID}/${FILE}.pdf`,
  contentType: 'application/pdf',
  size: 3,
};

const post = (body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new Request('https://w.test/api/archivos', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'sec-fetch-site': 'same-origin',
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );

const signer = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

describe('POST /api/archivos', () => {
  beforeEach(() => {
    session.token = 'cognito-access';
    vi.stubEnv('NEXT_PUBLIC_STORAGE_BACKEND', 'aws');
    vi.stubEnv('NEXT_PUBLIC_STORAGE_SIGNER_URL', SIGNER);
    signer.mockReset();
    vi.stubGlobal('fetch', signer);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('signs with the token of the cookie and answers only the presigned PUT', async () => {
    signer.mockResolvedValue(
      Response.json({ url: S3, headers: { 'If-None-Match': '*' }, internal: 'x' }),
    );
    const response = await post(upload);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ url: S3, headers: { 'If-None-Match': '*' } });
    expect(signer).toHaveBeenCalledTimes(1);
    const [url, init] = signer.mock.calls[0] ?? [];
    expect(url).toBe(SIGNER);
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer cognito-access');
    expect(JSON.parse(String(init?.body))).toEqual(upload);
  });

  it('passes on the refusal of Postgres, and 401 without a session', async () => {
    signer.mockResolvedValue(Response.json({ error: 'forbidden' }, { status: 403 }));
    const refused = await post(upload);
    expect([refused.status, await refused.json()]).toEqual([403, { error: 'forbidden' }]);
    signer.mockClear();
    session.token = null;
    expect((await post(upload)).status).toBe(401);
    expect(signer).not.toHaveBeenCalled();
  });

  it('never calls the signer for another site or for anything off the list', async () => {
    expect((await post(upload, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    const documents = `${ID}/company/${ID}/${FILE}.pdf`;
    for (const body of [
      null,
      { ...upload, action: 'download' },
      { action: 'download', bucket: 'documents', path: documents, expiresIn: 60 },
      { ...upload, bucket: 'invoices' },
      { ...upload, bucket: 'evidence' },
      { ...upload, path: `${ID}/../${FILE}.pdf` },
      { ...upload, path: `${ID}/${FILE}.html` },
      { ...upload, path: `${ID}/${FILE}.png` },
      { ...upload, path: `${ID}/${FILE}.pdf\n` },
      { ...upload, contentType: 'text/html' },
      { ...upload, contentType: 'constructor' },
      { ...upload, size: 0 },
      { ...upload, size: 15 * 1024 * 1024 + 1 },
      { ...upload, url: 'https://evil.test' },
      { action: 'confirm', bucket: 'documents', path: `${ID}/otro/${ID}/${FILE}.pdf` },
    ]) {
      expect((await post(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(signer).not.toHaveBeenCalled();
  });

  it('takes the paths of the chat and the company documents', async () => {
    signer.mockImplementation(() => Promise.resolve(Response.json({ ok: true })));
    for (const [bucket, path] of [
      ['chat', `${ID}/${FILE}.heic`],
      ['documents', `${ID}/company/${ID}/${FILE}.jpg`],
    ]) {
      const response = await post({ action: 'confirm', bucket, path });
      expect([response.status, await response.json()]).toEqual([200, { ok: true }]);
    }
  });

  it('is closed while the files are in Supabase Storage', async () => {
    vi.stubEnv('NEXT_PUBLIC_STORAGE_BACKEND', '');
    expect((await post(upload)).status).toBe(404);
    expect(signer).not.toHaveBeenCalled();
  });

  it('serves browserFileStorage: sign, PUT straight to S3, confirm, no token in the browser', async () => {
    const browserCalls: { url: string; init: RequestInit | undefined }[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url === SIGNER) {
        const { action } = JSON.parse(String(init?.body)) as { action: string };
        return Response.json(action === 'upload' ? { url: S3, headers: { a: 'b' } } : { ok: true });
      }
      browserCalls.push({ url, init });
      if (url === S3) return new Response(null, { status: 200 });
      return post(JSON.parse(String(init?.body)));
    });
    const result = await browserFileStorage()
      ?.from('trip-documents')
      .upload(upload.path, new Blob(['pdf']), { contentType: upload.contentType, upsert: false });
    expect(result).toEqual({ data: { path: upload.path }, error: null });
    expect(browserCalls.map(({ url }) => url)).toEqual(['/api/archivos', S3, '/api/archivos']);
    expect(browserCalls[0]?.init?.redirect).toBe('error');
    expect(JSON.stringify(browserCalls)).not.toContain('cognito-access');
  });
});
