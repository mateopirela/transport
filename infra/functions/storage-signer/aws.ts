// The AWS side of the storage signer: presigned URLs, HeadObject and the
// data API settings from Secrets Manager. Kept apart from core.ts so the
// presigning itself is tested offline (aws.test.ts) with fake credentials.

import {
  GetObjectCommand,
  HeadObjectCommand,
  NotFound,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { GetSecretValueCommand, type SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { contentDisposition, type DataApiConfig, type StoredObject } from './core.js';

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

/**
 * Presigned PUT. The signature covers the content type, the exact length and
 * If-None-Match (signed headers) and the uploader's id (x-amz-meta-owner,
 * moved to the query string): changing any of them breaks the signature, so
 * the client cannot upload something else, a bigger file, overwrite an
 * existing object or claim another uploader.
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
    Metadata: { owner: input.owner },
  });
  return getSignedUrl(s3, command, {
    expiresIn: input.expiresIn,
    signableHeaders: new Set(['content-type', 'content-length', 'if-none-match']),
  });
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

const CONFIG_TTL_MS = 5 * 60 * 1000;

/** Reads the secret at most every five minutes (a rotated key is picked up). */
export function secretConfigLoader(
  client: SecretsManagerClient,
  secretId: string,
): () => Promise<DataApiConfig | null> {
  let cached: { at: number; value: DataApiConfig | null } | null = null;
  return async () => {
    if (cached && Date.now() - cached.at < CONFIG_TTL_MS) return cached.value;
    const secret = await client.send(new GetSecretValueCommand({ SecretId: secretId }));
    const value = parseDataApiConfig(secret.SecretString);
    cached = { at: Date.now(), value };
    return value;
  };
}
