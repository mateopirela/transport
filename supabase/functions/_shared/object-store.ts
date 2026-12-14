// Files in S3 for the Edge Functions that read or write a Storage bucket
// directly (AWS14, docs/plan-aws.md §3.1): `shared-document-url` signs a
// shared document of `documents`, and the CFDI functions take the invoice
// files of `invoices`.
//
// With STORAGE_BACKEND=aws (in the function's data API secret on Lambda) the
// handlers use this store instead of Supabase Storage. The handlers stay
// free of AWS code (they also run on Deno in Supabase): the Lambda entries
// pass an implementation built on the AWS SDK
// (infra/functions/edge/files.ts), and Supabase passes none.
//
// Keys are `<bucket>/<path>`, the same layout as the storage signer (AWS6):
// one S3 bucket, each Supabase bucket a folder.
//
// Uploads are tagged as pending when they are signed. A lifecycle rule of the
// bucket (storage-stack.ts) deletes pending objects after a day, so a file
// uploaded and never confirmed does not stay. Confirming removes the tag.

export interface StoredFile {
  readonly size: number;
  readonly contentType: string;
  readonly etag: string;
  /** x-amz-meta-owner, set by the signed upload URL. */
  readonly owner: string | null;
}

export interface SignedUpload {
  readonly url: string;
  /** Headers the client must send with the PUT (they are signed). */
  readonly headers: Record<string, string>;
}

export interface ObjectStore {
  /** A GET URL of `key` that lives `expiresIn` seconds. */
  presignGet(key: string, expiresIn: number): Promise<string>;
  /**
   * A PUT URL of `key` that only takes this type and exact size, never
   * replaces an object, records `owner` and tags the object as pending.
   */
  presignPut(input: {
    key: string;
    contentType: string;
    size: number;
    owner: string;
    expiresIn: number;
  }): Promise<SignedUpload>;
  /** The object's metadata, or null when it is not there. */
  head(key: string): Promise<StoredFile | null>;
  /** The object's bytes, or null when it is missing or larger than `maxBytes`. */
  read(key: string, maxBytes: number): Promise<Uint8Array<ArrayBuffer> | null>;
  /** Removes the pending tag: the lifecycle rule keeps the object. */
  confirm(key: string): Promise<void>;
  /** Puts the pending tag back: the lifecycle rule removes the object. */
  release(key: string): Promise<void>;
}

/** Whether STORAGE_BACKEND asks for S3 (`aws`, any case). Anything else is Supabase Storage. */
export function isAwsStorageBackend(value: string | undefined): boolean {
  return (value ?? '').trim().toLowerCase() === 'aws';
}

/** The S3 key of a Storage object: the bucket is the first folder. */
export function objectKeyOf(bucket: string, path: string): string {
  return `${bucket}/${path}`;
}
