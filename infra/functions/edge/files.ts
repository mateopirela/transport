// The S3 store of the Edge Functions that touch files directly on Lambda
// (AWS14): shared-document-url and the CFDI functions. It implements
// supabase/functions/_shared/object-store.ts with the same presigning and
// tagging as the storage signer (../storage-signer/aws.ts), on the files
// bucket of TransportStorage (FILES_BUCKET, set by CDK; a secret cannot
// change it, runtime.ts).
//
// The handlers use it only with STORAGE_BACKEND=aws. The role of each
// function can only reach its own folder of the bucket (functions-stack.ts).

import type { S3Client } from '@aws-sdk/client-s3';
import type { ObjectStore } from '../../../supabase/functions/_shared/object-store.ts';
import {
  confirmObject,
  createS3Client,
  headObject,
  presignGet,
  presignPut,
  readObject,
  releaseObject,
  uploadHeaders,
} from '../storage-signer/aws.ts';

export function s3ObjectStore(s3: S3Client, bucket: string): ObjectStore {
  return {
    presignGet: (key, expiresIn) => presignGet(s3, bucket, { key, expiresIn }),
    presignPut: async (input) => ({
      url: await presignPut(s3, bucket, input),
      headers: uploadHeaders(input.contentType),
    }),
    head: (key) => headObject(s3, bucket, key),
    read: (key, maxBytes) => readObject(s3, bucket, key, maxBytes),
    confirm: (key) => confirmObject(s3, bucket, key),
    release: (key) => releaseObject(s3, bucket, key),
  };
}

/** The store of this function, or undefined when CDK gave it no bucket. */
export function objectStoreFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  region: string,
): ObjectStore | undefined {
  const bucket = env.FILES_BUCKET;
  return bucket ? s3ObjectStore(createS3Client(region), bucket) : undefined;
}
