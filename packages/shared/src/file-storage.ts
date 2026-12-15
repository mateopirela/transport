// File storage for the web and the app (AWS6, docs/plan-aws.md §8).
//
// STORAGE_BACKEND picks where the files live:
//   - `supabase` (the default): Supabase Storage, exactly as before;
//   - `aws`: a private S3 bucket. The storage-signer Lambda
//     (infra/functions/storage-signer) asks Postgres with the user's own
//     token whether the user may read or upload the object (the same RLS
//     policies of storage.objects) and only then signs a short-lived URL.
//
// Both give the call sites the same `{ data, error }` shape as supabase-js,
// so switching backends changes no screen. Nothing secret is read here: the
// signer URL is public and every request carries the user's session token.

export type StorageBackend = 'supabase' | 'aws';

export interface StorageConfig {
  readonly backend: StorageBackend;
  /** Function URL of the storage-signer Lambda (aws only). */
  readonly signerUrl: string | null;
}

/**
 * Reads STORAGE_BACKEND and the signer URL. Anything but a complete AWS
 * configuration means Supabase, so a missing or mistyped value never breaks
 * uploads. The signer URL must be https (http only on loopback, for tests).
 */
export function resolveStorageConfig(
  backend: string | undefined | null,
  signerUrl: string | undefined | null,
): StorageConfig {
  if ((backend ?? '').trim().toLowerCase() !== 'aws')
    return { backend: 'supabase', signerUrl: null };
  const url = parseSignerUrl(signerUrl);
  return url ? { backend: 'aws', signerUrl: url } : { backend: 'supabase', signerUrl: null };
}

function parseSignerUrl(value: string | undefined | null): string | null {
  const raw = (value ?? '').trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return null;
  if (url.username || url.password || url.search || url.hash) return null;
  return url.toString();
}

/** What an upload accepts: the browser's File/Blob or the app's bytes. */
export type StorageBody = Blob | ArrayBuffer | Uint8Array;

export interface StorageError {
  readonly message: string;
  /** HTTP status as a string, like Supabase Storage errors ('409' = already there). */
  readonly statusCode: string;
}

export type StorageResult<T> = { data: T; error: null } | { data: null; error: StorageError };

export interface UploadOptions {
  readonly contentType: string;
  /** Files are never overwritten: only `false` is supported. */
  readonly upsert: false;
}

export interface SignedUrlOptions {
  /** Downloads with this file name instead of opening inline. */
  readonly download?: string;
}

export interface BucketApi {
  upload(
    path: string,
    body: StorageBody,
    options: UploadOptions,
  ): Promise<StorageResult<{ path: string }>>;
  createSignedUrl(
    path: string,
    expiresIn: number,
    options?: SignedUrlOptions,
  ): Promise<StorageResult<{ signedUrl: string }>>;
}

export interface FileStorage {
  from(bucket: string): BucketApi;
}

/** The part of a supabase-js client that file storage uses. */
export interface StorageClient {
  storage: {
    from(bucket: string): {
      upload(
        path: string,
        body: StorageBody,
        options: { contentType: string; upsert: boolean },
      ): Promise<{ data: { path: string } | null; error: unknown }>;
      createSignedUrl(
        path: string,
        expiresIn: number,
        options?: { download?: string | boolean },
      ): Promise<{ data: { signedUrl: string } | null; error: unknown }>;
    };
  };
  auth: {
    getSession(): Promise<{ data: { session: { access_token: string } | null } }>;
  };
}

export interface FileStorageOptions {
  readonly client: StorageClient;
  readonly config: StorageConfig;
  /** For tests; the global fetch otherwise. */
  readonly fetch?: typeof fetch;
}

/** Longest a signed URL may live (the signer clamps it too). */
export const MAX_SIGNED_URL_SECONDS = 300;

/**
 * Buckets that move to S3 with STORAGE_BACKEND=aws: all five. A bucket moves
 * only when every reader and writer of its files can work on S3. `documents`
 * and `invoices` waited for AWS14, because two kinds of Edge Function touch
 * them directly: `shared-document-url` signs shared documents and the CFDI
 * functions take the invoice files. On Lambda they read and write S3 when
 * their own STORAGE_BACKEND is `aws` (supabase/functions/_shared/object-store.ts),
 * so the setting must be the same on the clients and on the functions.
 */
export const AWS_STORAGE_BUCKETS: readonly string[] = [
  'chat',
  'evidence',
  'trip-documents',
  'documents',
  'invoices',
];

export function createFileStorage({
  client,
  config,
  fetch: fetchImpl,
}: FileStorageOptions): FileStorage {
  const supabase = supabaseStorage(client);
  if (config.backend !== 'aws' || !config.signerUrl) return supabase;
  const aws = createSignerStorage(
    createSignerCall({ client, signerUrl: config.signerUrl, fetch: fetchImpl }),
    fetchImpl,
  );
  return {
    from: (bucket) => (AWS_STORAGE_BUCKETS.includes(bucket) ? aws : supabase).from(bucket),
  };
}

function supabaseStorage(client: StorageClient): FileStorage {
  return {
    from(bucket) {
      const api = client.storage.from(bucket);
      return {
        async upload(path, body, options) {
          const { data, error } = await api.upload(path, body, options);
          if (error || !data) return { data: null, error: toStorageError(error) };
          return { data: { path: data.path }, error: null };
        },
        async createSignedUrl(path, expiresIn, options) {
          const { data, error } = await api.createSignedUrl(
            path,
            expiresIn,
            options?.download ? { download: options.download } : undefined,
          );
          if (error || !data) return { data: null, error: toStorageError(error) };
          return { data: { signedUrl: data.signedUrl }, error: null };
        },
      };
    },
  };
}

/** Keeps the status of a Supabase Storage error so callers can tell a duplicate apart. */
function toStorageError(error: unknown): StorageError {
  if (typeof error === 'object' && error !== null) {
    const fields = error as { message?: unknown; statusCode?: unknown; status?: unknown };
    const message = typeof fields.message === 'string' ? fields.message : 'storage error';
    if (typeof fields.statusCode === 'string') return { message, statusCode: fields.statusCode };
    if (typeof fields.status === 'number') return { message, statusCode: String(fields.status) };
    return { message, statusCode: '500' };
  }
  return { message: 'storage error', statusCode: '500' };
}

function failure(statusCode: number, message: string): { data: null; error: StorageError } {
  return { data: null, error: { message, statusCode: String(statusCode) } };
}

function bodySize(body: StorageBody): number {
  if (body instanceof ArrayBuffer) return body.byteLength;
  if (body instanceof Uint8Array) return body.byteLength;
  return body.size;
}

export interface SignerResponse {
  readonly status: number;
  readonly body: Record<string, unknown>;
}

/** One request to the storage signer (`upload`, `confirm` or `download`). */
export type SignerCall = (payload: Record<string, unknown>) => Promise<SignerResponse>;

/** The status and JSON object of a signer answer; anything else reads as an empty object. */
export async function readSignerResponse(response: Response): Promise<SignerResponse> {
  const parsed: unknown = await response.json().catch(() => null);
  const isObject = typeof parsed === 'object' && parsed !== null;
  return { status: response.status, body: isObject ? (parsed as Record<string, unknown>) : {} };
}

/**
 * Calls the signer with the session token of `client`; without a session it
 * answers 401 and calls nothing. The web's server uses it alone for the
 * browser, which never has the token (AWS20).
 */
export function createSignerCall(options: {
  readonly client: StorageClient;
  readonly signerUrl: string;
  readonly fetch?: typeof fetch;
}): SignerCall {
  const { client, signerUrl } = options;
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  return async (payload) => {
    const { data } = await client.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return { status: 401, body: { error: 'not_authenticated' } };
    return readSignerResponse(
      await fetchImpl(signerUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      }),
    );
  };
}

/**
 * Files in S3 through `call`: an upload is signed, PUT straight to S3 with
 * `fetch` and confirmed. `call` reaches the signer (createSignerCall) or, in
 * the web's browser, the web's own server (AWS20).
 */
export function createSignerStorage(
  call: SignerCall,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): FileStorage {
  function errorOf(response: SignerResponse): { data: null; error: StorageError } {
    const message = typeof response.body.error === 'string' ? response.body.error : 'storage error';
    return failure(response.status, message);
  }

  async function confirm(bucket: string, path: string) {
    const confirmed = await call({ action: 'confirm', bucket, path });
    return confirmed.status === 200 ? null : errorOf(confirmed);
  }

  return {
    from(bucket) {
      return {
        async upload(path, body, options) {
          try {
            const signed = await call({
              action: 'upload',
              bucket,
              path,
              contentType: options.contentType,
              size: bodySize(body),
            });
            if (signed.status === 409) return failure(409, 'The resource already exists');
            if (signed.status !== 200) return errorOf(signed);
            const url = signed.body.url;
            const headers = signed.body.headers;
            if (typeof url !== 'string' || typeof headers !== 'object' || headers === null) {
              return failure(502, 'invalid signer response');
            }
            const put = await fetchImpl(url, {
              method: 'PUT',
              headers: headers as Record<string, string>,
              body: body as NonNullable<RequestInit['body']>,
            });
            // 412: the file is already in S3 (an earlier attempt landed but
            // was not confirmed). Confirming finishes that attempt; the
            // caller still hears "already exists", as with Supabase.
            if (put.status === 412) {
              const confirmError = await confirm(bucket, path);
              return confirmError ?? failure(409, 'The resource already exists');
            }
            if (!put.ok) return failure(put.status, 'upload failed');
            const confirmError = await confirm(bucket, path);
            if (confirmError) return confirmError;
            return { data: { path }, error: null };
          } catch {
            return failure(503, 'network error');
          }
        },
        async createSignedUrl(path, expiresIn, options) {
          try {
            const signed = await call({
              action: 'download',
              bucket,
              path,
              expiresIn: Math.min(Math.max(Math.trunc(expiresIn), 1), MAX_SIGNED_URL_SECONDS),
              ...(options?.download ? { download: options.download } : {}),
            });
            if (signed.status !== 200) return errorOf(signed);
            const signedUrl = signed.body.signedUrl;
            if (typeof signedUrl !== 'string') return failure(502, 'invalid signer response');
            return { data: { signedUrl }, error: null };
          } catch {
            return failure(503, 'network error');
          }
        },
      };
    },
  };
}
