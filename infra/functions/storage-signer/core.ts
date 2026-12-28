// Storage signer (AWS6, docs/plan-aws.md §3.1 and §8): the logic, without AWS
// clients, so the tests run it with fakes (core.test.ts).
//
// The function never decides who may do what. For every request it calls the
// RPC public.storage_object_access on the data API (PostgREST) WITH THE
// USER'S OWN TOKEN: PostgREST verifies the token (signature and expiry) and
// the RPC runs the RLS policies of storage.objects as that user. Only an
// "allowed" answer is signed. A token PostgREST rejects never gets a URL.
//
//   upload   -> presigned PUT (5 minutes) with the content type, the exact
//               size, If-None-Match: * (never overwrites), the pending tag
//               (AWS14) and the uploader's id in the object metadata, all
//               covered by the signature.
//   confirm  -> after the PUT: HeadObject, same uploader, the pending tag
//               removed, then the row of storage.objects through
//               storage_register_object_service (service role). Until then
//               the file cannot be read and submit_document refuses it; if
//               nobody confirms, the bucket's lifecycle rule deletes it.
//   download -> presigned GET (1 to 300 seconds) of a file the user can read.

import { isServiceToken } from '../service-token/token.ts';

export const BUCKETS = ['documents', 'evidence', 'chat', 'trip-documents', 'invoices'] as const;
export type Bucket = (typeof BUCKETS)[number];

/** Largest file of any bucket (evidence and trip-documents, 15 MiB). Each bucket's own limit is applied on confirm. */
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
export const UPLOAD_URL_SECONDS = 300;
export const MAX_DOWNLOAD_SECONDS = 300;
export const DEFAULT_DOWNLOAD_SECONDS = 60;
const MAX_BODY_BYTES = 4096;
const MAX_TOKEN_LENGTH = 8192;

const JWT_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u;
const PATH_SHAPE = /^[A-Za-z0-9][A-Za-z0-9/_.-]{0,511}$/u;
const CONTENT_TYPE_SHAPE = /^[a-z]+\/[a-z0-9.+-]{1,80}$/u;
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/** Where the RPCs are (from Secrets Manager, filled by Mateo: infra/functions/storage-signer/README.md). */
export interface DataApiConfig {
  /** PostgREST base URL, e.g. https://<project>.supabase.co/rest/v1 */
  readonly dataApiUrl: string;
  /** Public key PostgREST asks for (Supabase's anon key). */
  readonly anonKey: string;
  /** Service role key: only for storage_register_object_service. */
  readonly serviceRoleKey: string;
}

export interface StoredObject {
  readonly size: number;
  readonly contentType: string;
  readonly etag: string;
  /** x-amz-meta-owner, set by the signed upload URL. */
  readonly owner: string | null;
}

export interface SignerDeps {
  loadConfig(): Promise<DataApiConfig | null>;
  fetch: typeof fetch;
  presignPut(input: {
    key: string;
    contentType: string;
    size: number;
    owner: string;
    expiresIn: number;
  }): Promise<string>;
  presignGet(input: { key: string; expiresIn: number; download?: string }): Promise<string>;
  headObject(key: string): Promise<StoredObject | null>;
  /** Removes the pending tag (AWS14): the lifecycle rule keeps the object. */
  confirmObject(key: string): Promise<void>;
  /** Puts the pending tag back: the lifecycle rule removes the object. */
  releaseObject(key: string): Promise<void>;
  /** The headers the client must send with the presigned PUT (all signed). */
  uploadHeaders(contentType: string): Record<string, string>;
  /** One JSON line per request. Never receives tokens, keys, paths or URLs. */
  log(entry: Record<string, unknown>): void;
}

export interface SignerRequest {
  readonly method: string;
  /** Lower-case header names. */
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly body: string | null;
}

export interface SignerResponse {
  readonly statusCode: number;
  readonly headers: Record<string, string>;
  readonly body: string;
}

type Action = 'upload' | 'confirm' | 'download';

type Parsed =
  | { action: 'upload'; bucket: Bucket; path: string; contentType: string; size: number }
  | { action: 'confirm'; bucket: Bucket; path: string }
  | { action: 'download'; bucket: Bucket; path: string; expiresIn: number; download?: string };

function respond(statusCode: number, body: Record<string, unknown>): SignerResponse {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(body),
  };
}

/** The S3 key of an object: the Supabase bucket is the first folder. */
export function objectKey(bucket: Bucket, path: string): string {
  return `${bucket}/${path}`;
}

export function isValidPath(path: unknown): path is string {
  return (
    typeof path === 'string' &&
    PATH_SHAPE.test(path) &&
    !path.includes('..') &&
    !path.includes('//') &&
    !path.endsWith('/')
  );
}

export function bearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer ([^\s]+)$/u.exec(header.trim());
  const token = match?.[1];
  if (!token || token.length > MAX_TOKEN_LENGTH || !JWT_SHAPE.test(token)) return null;
  return token;
}

/** A file name for Content-Disposition: printable, no quotes or separators. */
export function safeDownloadName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value
    .normalize('NFC')
    // Control characters (C0 and DEL) and the characters that end a header
    // parameter or a path.
    .replace(/\p{Cc}/gu, '')
    .replace(/["\\/;]/gu, '')
    .trim()
    .slice(0, 150);
  return cleaned || null;
}

export function contentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/gu, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function parse(body: string | null): Parsed | null {
  if (!body || body.length > MAX_BODY_BYTES) return null;
  let input: unknown;
  try {
    input = JSON.parse(body);
  } catch {
    return null;
  }
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null;
  const fields = input as Record<string, unknown>;
  const action = fields.action as Action;
  const bucket = fields.bucket;
  const path = fields.path;
  if (typeof bucket !== 'string' || !(BUCKETS as readonly string[]).includes(bucket)) return null;
  if (!isValidPath(path)) return null;
  const b = bucket as Bucket;

  if (action === 'upload') {
    const contentType =
      typeof fields.contentType === 'string' ? fields.contentType.toLowerCase() : '';
    const size = fields.size;
    if (!CONTENT_TYPE_SHAPE.test(contentType)) return null;
    if (typeof size !== 'number' || !Number.isInteger(size) || size < 1 || size > MAX_UPLOAD_BYTES)
      return null;
    return { action, bucket: b, path, contentType, size };
  }
  if (action === 'confirm') return { action, bucket: b, path };
  if (action === 'download') {
    const raw = fields.expiresIn ?? DEFAULT_DOWNLOAD_SECONDS;
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > MAX_DOWNLOAD_SECONDS)
      return null;
    const download = fields.download === undefined ? undefined : safeDownloadName(fields.download);
    if (download === null) return null;
    return { action, bucket: b, path, expiresIn: raw, ...(download ? { download } : {}) };
  }
  return null;
}

type AccessResult =
  | { kind: 'answer'; result: 'allowed' | 'exists' | 'denied'; userId: string | null }
  | { kind: 'unauthorized' }
  | { kind: 'error' };

async function rpc(
  deps: SignerDeps,
  config: DataApiConfig,
  name: string,
  bearer: string,
  args: Record<string, unknown>,
): Promise<{ status: number; body: unknown }> {
  const response = await deps.fetch(`${config.dataApiUrl}/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: bearer === config.serviceRoleKey ? config.serviceRoleKey : config.anonKey,
      Authorization: `Bearer ${bearer}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(5000),
  });
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

async function access(
  deps: SignerDeps,
  config: DataApiConfig,
  token: string,
  bucket: Bucket,
  path: string,
  operation: 'read' | 'upload',
): Promise<AccessResult> {
  const { status, body } = await rpc(deps, config, 'storage_object_access', token, {
    p_bucket: bucket,
    p_name: path,
    p_operation: operation,
  });
  // PostgREST answers 401 for a missing, expired or forged token (and 403
  // for a role that may not call the RPC, e.g. anon).
  if (status === 401 || status === 403) return { kind: 'unauthorized' };
  if (status !== 200 || typeof body !== 'object' || body === null) return { kind: 'error' };
  const fields = body as { result?: unknown; user_id?: unknown };
  const result = fields.result;
  if (result !== 'allowed' && result !== 'exists' && result !== 'denied') return { kind: 'error' };
  const userId =
    typeof fields.user_id === 'string' && UUID_SHAPE.test(fields.user_id) ? fields.user_id : null;
  // An allowed answer must name the user (the uploader); without one, deny.
  if (result !== 'denied' && !userId) return { kind: 'error' };
  return { kind: 'answer', result, userId };
}

const REGISTER_STATUS: Record<string, number> = {
  registered: 200,
  exists: 200,
  too_large: 413,
  type_not_allowed: 415,
  unknown_bucket: 400,
};

export async function handleRequest(
  request: SignerRequest,
  deps: SignerDeps,
): Promise<SignerResponse> {
  const started = Date.now();
  let action = 'unknown';
  let bucket = 'unknown';
  const done = (response: SignerResponse, reason: string): SignerResponse => {
    deps.log({ action, bucket, status: response.statusCode, reason, ms: Date.now() - started });
    return response;
  };

  if (request.method !== 'POST')
    return done(respond(405, { error: 'method_not_allowed' }), 'method');
  const token = bearerToken(request.headers.authorization);
  if (!token) return done(respond(401, { error: 'not_authenticated' }), 'no_token');
  const parsed = parse(request.body);
  if (!parsed) return done(respond(400, { error: 'invalid_request' }), 'invalid');
  action = parsed.action;
  bucket = parsed.bucket;

  const config = await deps.loadConfig();
  if (!config) return done(respond(503, { error: 'not_configured' }), 'not_configured');
  // The service role key (or any service token, AWS13) is never accepted as
  // a user token.
  if (token === config.serviceRoleKey || isServiceToken(token))
    return done(respond(401, { error: 'not_authenticated' }), 'service_token');

  try {
    const key = objectKey(parsed.bucket, parsed.path);

    if (parsed.action === 'download') {
      const answer = await access(deps, config, token, parsed.bucket, parsed.path, 'read');
      if (answer.kind === 'unauthorized')
        return done(respond(401, { error: 'not_authenticated' }), 'rejected_token');
      if (answer.kind === 'error')
        return done(respond(502, { error: 'authorization_unavailable' }), 'rpc_error');
      // Unreadable and missing look the same, like Supabase Storage.
      if (answer.result !== 'allowed') return done(respond(404, { error: 'not_found' }), 'denied');
      const signedUrl = await deps.presignGet({
        key,
        expiresIn: parsed.expiresIn,
        ...(parsed.download ? { download: parsed.download } : {}),
      });
      return done(respond(200, { signedUrl }), 'signed');
    }

    const answer = await access(deps, config, token, parsed.bucket, parsed.path, 'upload');
    if (answer.kind === 'unauthorized')
      return done(respond(401, { error: 'not_authenticated' }), 'rejected_token');
    if (answer.kind === 'error')
      return done(respond(502, { error: 'authorization_unavailable' }), 'rpc_error');
    if (answer.result === 'denied') return done(respond(403, { error: 'forbidden' }), 'denied');
    const userId = answer.userId as string;

    if (parsed.action === 'upload') {
      if (answer.result === 'exists') return done(respond(409, { error: 'exists' }), 'exists');
      const url = await deps.presignPut({
        key,
        contentType: parsed.contentType,
        size: parsed.size,
        owner: userId,
        expiresIn: UPLOAD_URL_SECONDS,
      });
      return done(respond(200, { url, headers: deps.uploadHeaders(parsed.contentType) }), 'signed');
    }

    // confirm
    const stored = await deps.headObject(key);
    if (!stored) return done(respond(404, { error: 'not_uploaded' }), 'not_in_s3');
    if (stored.owner !== userId)
      return done(respond(403, { error: 'forbidden' }), 'other_uploader');
    // The tag first (AWS14): a file with a row must never be removed by the
    // lifecycle rule of unconfirmed uploads. Removing it twice is harmless.
    await deps.confirmObject(key);
    const registered = await rpc(
      deps,
      config,
      'storage_register_object_service',
      config.serviceRoleKey,
      {
        p_bucket: parsed.bucket,
        p_name: parsed.path,
        p_owner: userId,
        p_size: stored.size,
        p_mimetype: stored.contentType,
        p_etag: stored.etag,
      },
    );
    const outcome = typeof registered.body === 'string' ? registered.body : '';
    const status = registered.status === 200 ? REGISTER_STATUS[outcome] : undefined;
    // The database refused the file (size or type of the bucket): no row was
    // made, so it goes back to pending and the lifecycle rule removes it. On
    // an unclear failure the tag stays off: a row may exist.
    // A file that already had its row (a repeated confirm) is never released,
    // whatever the bucket's limits say today.
    if (status !== undefined && status !== 200 && answer.result !== 'exists') {
      await deps.releaseObject(key).catch(() => undefined);
    }
    if (status === undefined) {
      const forbidden = registered.status === 403 || registered.status === 401;
      return done(
        respond(forbidden ? 403 : 502, { error: forbidden ? 'forbidden' : 'register_failed' }),
        'register_error',
      );
    }
    return done(respond(status, status === 200 ? { ok: true } : { error: outcome }), outcome);
  } catch {
    return done(respond(502, { error: 'unavailable' }), 'exception');
  }
}
