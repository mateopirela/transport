import { describe, expect, it, vi } from 'vitest';

import {
  AWS_STORAGE_BUCKETS,
  createFileStorage,
  resolveStorageConfig,
  type StorageClient,
} from './file-storage';

const SIGNER = 'https://signer.example.test/';

function fakeClient(token: string | null = 'user-token') {
  const upload = vi.fn(async (path: string) => ({ data: { path }, error: null as unknown }));
  const createSignedUrl = vi.fn(async () => ({
    data: { signedUrl: 'https://supabase.example.test/signed' },
    error: null as unknown,
  }));
  const client: StorageClient = {
    storage: { from: vi.fn(() => ({ upload, createSignedUrl })) },
    auth: {
      getSession: async () => ({ data: { session: token ? { access_token: token } : null } }),
    },
  };
  return { client, upload, createSignedUrl };
}

interface Reply {
  status: number;
  body?: unknown;
}

function fakeFetch(replies: Reply[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const reply = replies.shift() ?? { status: 500 };
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
      status: reply.status,
    });
  });
  return { fetchFn: fetchFn as unknown as typeof fetch, calls };
}

const aws = resolveStorageConfig('aws', SIGNER);
const bytes = new Uint8Array([1, 2, 3]);

describe('resolveStorageConfig', () => {
  it('defaults to Supabase', () => {
    expect(resolveStorageConfig(undefined, undefined)).toEqual({
      backend: 'supabase',
      signerUrl: null,
    });
    expect(resolveStorageConfig('supabase', SIGNER)).toEqual({
      backend: 'supabase',
      signerUrl: null,
    });
    expect(resolveStorageConfig('s3', SIGNER).backend).toBe('supabase');
  });

  it('uses AWS only with a usable signer URL', () => {
    expect(resolveStorageConfig(' AWS ', SIGNER)).toEqual({ backend: 'aws', signerUrl: SIGNER });
    expect(resolveStorageConfig('aws', 'http://127.0.0.1:9000').backend).toBe('aws');
    for (const url of [
      '',
      'not a url',
      'http://signer.example.test',
      'https://u:p@signer.example.test',
      'https://s.example.test/?k=v',
    ]) {
      expect(resolveStorageConfig('aws', url).backend, url).toBe('supabase');
    }
  });
});

describe('Supabase backend', () => {
  it('passes calls through unchanged', async () => {
    const { client, upload, createSignedUrl } = fakeClient();
    const storage = createFileStorage({
      client,
      config: resolveStorageConfig(undefined, undefined),
    });
    expect(
      await storage
        .from('chat')
        .upload('a/b.jpg', bytes, { contentType: 'image/jpeg', upsert: false }),
    ).toEqual({
      data: { path: 'a/b.jpg' },
      error: null,
    });
    expect(upload).toHaveBeenCalledWith('a/b.jpg', bytes, {
      contentType: 'image/jpeg',
      upsert: false,
    });
    await storage.from('invoices').createSignedUrl('x.pdf', 60, { download: 'F.pdf' });
    expect(createSignedUrl).toHaveBeenCalledWith('x.pdf', 60, { download: 'F.pdf' });
  });

  it('keeps the status of a Storage error (409 = already there)', async () => {
    const { client, upload } = fakeClient();
    upload.mockResolvedValueOnce({
      data: null as never,
      error: { message: 'Duplicate', statusCode: '409' },
    });
    const storage = createFileStorage({
      client,
      config: resolveStorageConfig(undefined, undefined),
    });
    const result = await storage
      .from('evidence')
      .upload('p', bytes, { contentType: 'image/jpeg', upsert: false });
    expect(result.error).toEqual({ message: 'Duplicate', statusCode: '409' });
  });
});

describe('AWS backend', () => {
  it('signs, uploads with the signed headers and confirms', async () => {
    const { client } = fakeClient();
    const { fetchFn, calls } = fakeFetch([
      {
        status: 200,
        body: {
          url: 'https://s3.example.test/put',
          headers: { 'Content-Type': 'image/jpeg', 'If-None-Match': '*' },
        },
      },
      { status: 200 },
      { status: 200, body: { ok: true } },
    ]);
    const storage = createFileStorage({ client, config: aws, fetch: fetchFn });
    const result = await storage
      .from('chat')
      .upload('c/f.jpg', bytes, { contentType: 'image/jpeg', upsert: false });
    expect(result).toEqual({ data: { path: 'c/f.jpg' }, error: null });

    expect(calls[0]?.url).toBe(SIGNER);
    expect(calls[0]?.init.headers).toMatchObject({ Authorization: 'Bearer user-token' });
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      action: 'upload',
      bucket: 'chat',
      path: 'c/f.jpg',
      contentType: 'image/jpeg',
      size: 3,
    });
    expect(calls[1]).toMatchObject({
      url: 'https://s3.example.test/put',
      init: { method: 'PUT', headers: { 'Content-Type': 'image/jpeg', 'If-None-Match': '*' } },
    });
    expect(JSON.parse(String(calls[2]?.init.body))).toEqual({
      action: 'confirm',
      bucket: 'chat',
      path: 'c/f.jpg',
    });
  });

  it('reports a registered file as a duplicate, like Supabase', async () => {
    const { client } = fakeClient();
    const { fetchFn, calls } = fakeFetch([{ status: 409, body: { error: 'exists' } }]);
    const storage = createFileStorage({ client, config: aws, fetch: fetchFn });
    const result = await storage
      .from('evidence')
      .upload('p', bytes, { contentType: 'image/jpeg', upsert: false });
    expect(result.error?.statusCode).toBe('409');
    expect(calls).toHaveLength(1);
  });

  it('finishes an earlier attempt when S3 already has the file (412)', async () => {
    const { client } = fakeClient();
    const { fetchFn, calls } = fakeFetch([
      { status: 200, body: { url: 'https://s3.example.test/put', headers: {} } },
      { status: 412 },
      { status: 200, body: { ok: true } },
    ]);
    const storage = createFileStorage({ client, config: aws, fetch: fetchFn });
    const result = await storage
      .from('evidence')
      .upload('p', bytes, { contentType: 'image/jpeg', upsert: false });
    expect(result.error?.statusCode).toBe('409');
    expect(JSON.parse(String(calls[2]?.init.body)).action).toBe('confirm');
  });

  it('fails when the signer refuses, the upload fails or the confirmation fails', async () => {
    const cases: Reply[][] = [
      [{ status: 403, body: { error: 'forbidden' } }],
      [{ status: 200, body: { url: 'https://s3.example.test/put', headers: {} } }, { status: 403 }],
      [
        { status: 200, body: { url: 'https://s3.example.test/put', headers: {} } },
        { status: 200 },
        { status: 413, body: { error: 'too_large' } },
      ],
      [{ status: 200, body: { nope: true } }],
    ];
    for (const replies of cases) {
      const { client } = fakeClient();
      const { fetchFn } = fakeFetch(replies);
      const storage = createFileStorage({ client, config: aws, fetch: fetchFn });
      const result = await storage
        .from('trip-documents')
        .upload('p', bytes, { contentType: 'application/pdf', upsert: false });
      expect(result.data, JSON.stringify(replies)).toBeNull();
      expect(result.error).not.toBeNull();
    }
  });

  it('needs a session and never calls the signer without one', async () => {
    const { client } = fakeClient(null);
    const { fetchFn, calls } = fakeFetch([]);
    const storage = createFileStorage({ client, config: aws, fetch: fetchFn });
    const result = await storage.from('chat').createSignedUrl('p', 60);
    expect(result.error?.statusCode).toBe('401');
    expect(calls).toHaveLength(0);
  });

  it('asks for a signed download URL, clamped to five minutes', async () => {
    const { client } = fakeClient();
    const { fetchFn, calls } = fakeFetch([
      { status: 200, body: { signedUrl: 'https://s3.example.test/get' } },
    ]);
    const storage = createFileStorage({ client, config: aws, fetch: fetchFn });
    const result = await storage
      .from('trip-documents')
      .createSignedUrl('x.pdf', 3600, { download: 'F.pdf' });
    expect(result).toEqual({ data: { signedUrl: 'https://s3.example.test/get' }, error: null });
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      action: 'download',
      bucket: 'trip-documents',
      path: 'x.pdf',
      expiresIn: 300,
      download: 'F.pdf',
    });
  });

  it('turns a network failure into an error, not an exception', async () => {
    const { client } = fakeClient();
    const fetchFn = vi.fn(async () => {
      throw new TypeError('offline');
    }) as unknown as typeof fetch;
    const storage = createFileStorage({ client, config: aws, fetch: fetchFn });
    expect((await storage.from('chat').createSignedUrl('p', 60)).error?.statusCode).toBe('503');
  });
});

describe('buckets on S3 (AWS14)', () => {
  it('moves documents and invoices to S3 with AWS, like the other three', async () => {
    const { client, upload, createSignedUrl } = fakeClient();
    const { fetchFn, calls } = fakeFetch([
      { status: 200, body: { signedUrl: 'https://s3.test/get' } },
    ]);
    const storage = createFileStorage({ client, config: aws, fetch: fetchFn });
    const signed = await storage
      .from('invoices')
      .createSignedUrl('x.pdf', 60, { download: 'F.pdf' });
    expect(signed.data?.signedUrl).toBe('https://s3.test/get');
    expect(upload).not.toHaveBeenCalled();
    expect(createSignedUrl).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    expect(AWS_STORAGE_BUCKETS).toEqual([
      'chat',
      'evidence',
      'trip-documents',
      'documents',
      'invoices',
    ]);
  });
});
