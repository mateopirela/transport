import {
  createFileStorage,
  resolveStorageConfig,
  type FileStorage,
  type StorageClient,
} from '@transport/shared';

/**
 * Where the web keeps files (AWS6): Supabase Storage unless
 * NEXT_PUBLIC_STORAGE_BACKEND=aws and NEXT_PUBLIC_STORAGE_SIGNER_URL point to
 * the storage-signer Lambda. Both are public (inlined into the bundle); the
 * user's session token authorizes every request.
 */
export function fileStorage(client: StorageClient): FileStorage {
  return createFileStorage({
    client,
    config: resolveStorageConfig(
      process.env.NEXT_PUBLIC_STORAGE_BACKEND,
      process.env.NEXT_PUBLIC_STORAGE_SIGNER_URL,
    ),
  });
}

/**
 * Whether the files are in S3 (AWS14). The CFDI upload then goes straight to
 * S3 with presigned URLs instead of through the function.
 */
export function filesOnAws(): boolean {
  return (
    resolveStorageConfig(
      process.env.NEXT_PUBLIC_STORAGE_BACKEND,
      process.env.NEXT_PUBLIC_STORAGE_SIGNER_URL,
    ).backend === 'aws'
  );
}
