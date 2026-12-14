// The AWS side of the storage signer: presigned URLs, HeadObject and the
// data API settings from Secrets Manager. Kept apart from core.ts so the
// presigning itself is tested offline (aws.test.ts) with fake credentials.

import {
  DeleteObjectTaggingCommand,
  GetObjectCommand,
  HeadObjectCommand,
  NotFound,
  PutObjectCommand,
  PutObjectTaggingCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { GetSecretValueCommand, type SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  AWS_DATA_PLACEHOLDER_KEY,
  isAwsDataBackend,
  parseDataUrl,
} from '../service-token/data-backend.ts';
import { contentDisposition, type DataApiConfig, type StoredObject } from './core.js';
import { PENDING_UPLOAD_TAG, PENDING_UPLOAD_TAGGING } from './pending.ts';

/**
 * S3 client for presigning. Checksums only when an operation requires them:
 * with the SDK default (WHEN_SUPPORTED) a presigned PutObject URL would carry
 * the checksum of an empty body and every upload would fail.
 */
export function createS3Client(region: string): S3Client {
  return new S3Client({
    region,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

/** Headers the client sends with a presigned PUT; all of them are signed. */
export function uploadHeaders(contentType: string): Record<string, string> {
  return {
    'Content-Type': contentType,
    'If-None-Match': '*',
    'x-amz-tagging': PENDING_UPLOAD_TAGGING,
  };
}

/**
 * Presigned PUT. The signature covers the content type, the exact length,
 * If-None-Match and the pending tag (signed headers, AWS14) and the
 * uploader's id (x-amz-meta-owner, moved to the query string): changing or
 * leaving out any of them breaks the signature, so the client cannot upload
 * something else, a bigger file, overwrite an existing object, skip the
 * cleanup of unconfirmed uploads or claim another uploader. S3 reads object
 * tags only from the x-amz-tagging header, so it is never hoisted to the
 * query string.
 */
export async function presignPut(
  s3: S3Client,
  bucket: string,
  input: { key: string; contentType: string; size: number; owner: string; expiresIn: number },
): Promise<string> {
  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: input.key,
    ContentType: input.contentType,
    ContentLength: input.size,
    IfNoneMatch: '*',
    Tagging: PENDING_UPLOAD_TAGGING,
    Metadata: { owner: input.owner },
  });
  return getSignedUrl(s3, command, {
    expiresIn: input.expiresIn,
    signableHeaders: new Set(['content-type', 'content-length', 'if-none-match', 'x-amz-tagging']),
    unhoistableHeaders: new Set(['x-amz-tagging']),
  });
}

/** Confirms an upload: without the pending tag the lifecycle rule keeps it. */
export async function confirmObject(s3: S3Client, bucket: string, key: string): Promise<void> {
  await s3.send(new DeleteObjectTaggingCommand({ Bucket: bucket, Key: key }));
}

/** Puts the pending tag back on an object nobody will use: the lifecycle rule removes it. */
export async function releaseObject(s3: S3Client, bucket: string, key: string): Promise<void> {
  await s3.send(
    new PutObjectTaggingCommand({
      Bucket: bucket,
      Key: key,
      Tagging: { TagSet: [{ Key: PENDING_UPLOAD_TAG.key, Value: PENDING_UPLOAD_TAG.value }] },
    }),
  );
}

/**
 * The bytes of an object, or null when it is missing or larger than
 * `maxBytes` (the read stops there: a large object is never buffered).
 */
export async function readObject(
  s3: S3Client,
  bucket: string,
  key: string,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  let output;
  try {
    output = await s3.send(
      new GetObjectCommand({ Bucket: bucket, Key: key, Range: `bytes=0-${maxBytes}` }),
    );
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (status === 404 || (error as { name?: string }).name === 'NoSuchKey') return null;
    throw error;
  }
  // The range asks one byte more than allowed: getting it means the object is too large.
  const bytes = output.Body ? await output.Body.transformToByteArray() : new Uint8Array();
  if (bytes.byteLength > maxBytes) return null;
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  return copy;
}

/** Presigned GET, never cached by the browser; as a download when named. */
export async function presignGet(
  s3: S3Client,
  bucket: string,
  input: { key: string; expiresIn: number; download?: string },
): Promise<string> {
  const command = new GetObjectCommand({
    Bucket: bucket,
    Key: input.key,
    ResponseCacheControl: 'no-store',
    ...(input.download ? { ResponseContentDisposition: contentDisposition(input.download) } : {}),
  });
  return getSignedUrl(s3, command, { expiresIn: input.expiresIn });
}

export async function headObject(
  s3: S3Client,
  bucket: string,
  key: string,
): Promise<StoredObject | null> {
  try {
    const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return {
      size: head.ContentLength ?? 0,
      contentType: head.ContentType ?? '',
      etag: (head.ETag ?? '').replace(/"/gu, ''),
      owner: head.Metadata?.owner ?? null,
    };
  } catch (error) {
    if (error instanceof NotFound) return null;
    const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (status === 404) return null;
    throw error;
  }
}

/** Validates the JSON stored in the secret; null when it is not filled in yet. */
export function parseDataApiConfig(raw: string | undefined): DataApiConfig | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { dataApiUrl, anonKey, serviceRoleKey } = value as Record<string, unknown>;
  if (
    typeof dataApiUrl !== 'string' ||
    typeof anonKey !== 'string' ||
    typeof serviceRoleKey !== 'string'
  ) {
    return null;
  }
  if (!anonKey || !serviceRoleKey || anonKey === serviceRoleKey) return null;
  let url: URL;
  try {
    url = new URL(dataApiUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.search || url.hash || url.username || url.password)
    return null;
  return { dataApiUrl: url.toString().replace(/\/+$/u, ''), anonKey, serviceRoleKey };
}

/**
 * What the secret says: the Supabase settings of AWS6 (parseDataApiConfig),
 * or `{ "dataBackend": "aws" }` (AWS13) for PostgREST on AWS with a service
 * token instead of a stored key. Null when it is not filled in yet.
 */
export type StoredDataApi = { backend: 'aws' } | { backend: 'supabase'; config: DataApiConfig };

export function parseStoredDataApi(raw: string | undefined): StoredDataApi | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (
      typeof value === 'object' &&
      value !== null &&
      isAwsDataBackend(String((value as { dataBackend?: unknown }).dataBackend ?? ''))
    ) {
      return { backend: 'aws' };
    }
  } catch {
    return null;
  }
  const config = parseDataApiConfig(raw);
  return config ? { backend: 'supabase', config } : null;
}

/** The AWS side of DATA_BACKEND=aws: set by CDK, never read from the secret. */
export interface AwsDataApi {
  /** The origin of PostgREST on AWS (AWS8), read at run time (data-url.ts). */
  readonly dataUrl: () => Promise<string | undefined>;
  /** Mints the service token (AWS13); undefined without a signing key. */
  readonly serviceToken: (() => Promise<string>) | undefined;
}

/**
 * The data API of one request with DATA_BACKEND=aws: PostgREST on AWS, no
 * anon key and a service token for confirm. Null (the signer answers 503)
 * when DATA_URL, the key or KMS is missing: it never falls back to a key in
 * the secret.
 */
export async function awsDataApiConfig(aws: AwsDataApi): Promise<DataApiConfig | null> {
  const origin = parseDataUrl(await aws.dataUrl());
  if (!origin || !aws.serviceToken) return null;
  try {
    return {
      dataApiUrl: `${origin}/rest/v1`,
      anonKey: AWS_DATA_PLACEHOLDER_KEY,
      serviceRoleKey: await aws.serviceToken(),
    };
  } catch {
    return null;
  }
}

const CONFIG_TTL_MS = 5 * 60 * 1000;

/** Reads the secret at most every five minutes (a rotated key is picked up). */
export function secretConfigLoader(
  client: SecretsManagerClient,
  secretId: string,
  aws: AwsDataApi = { dataUrl: () => Promise.resolve(undefined), serviceToken: undefined },
): () => Promise<DataApiConfig | null> {
  let cached: { at: number; value: StoredDataApi | null } | null = null;
  return async () => {
    if (!cached || Date.now() - cached.at >= CONFIG_TTL_MS) {
      const secret = await client.send(new GetSecretValueCommand({ SecretId: secretId }));
      cached = { at: Date.now(), value: parseStoredDataApi(secret.SecretString) };
    }
    const stored = cached.value;
    if (!stored) return null;
    return stored.backend === 'aws' ? awsDataApiConfig(aws) : stored.config;
  };
}
