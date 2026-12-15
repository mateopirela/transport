import {
  createFileStorage,
  resolveStorageConfig,
  type FileStorage,
  type StorageClient,
} from '@transport/shared';

/** Both are public (inlined into the bundle); the user's session token authorizes every request. */
function storageConfig() {
  return resolveStorageConfig(
    process.env.NEXT_PUBLIC_STORAGE_BACKEND,
    process.env.NEXT_PUBLIC_STORAGE_SIGNER_URL,
  );
}

/**
 * Where the web keeps files (AWS6): Supabase Storage unless
 * NEXT_PUBLIC_STORAGE_BACKEND=aws and NEXT_PUBLIC_STORAGE_SIGNER_URL point to
 * the storage-signer Lambda. In the browser use browserFileStorage
 * (files/browser.ts): the session token is in an httpOnly cookie there.
 */
export function fileStorage(client: StorageClient): FileStorage {
  return createFileStorage({ client, config: storageConfig() });
}

/** The storage-signer Lambda's URL, or null while the files are in Supabase Storage. */
export function storageSignerUrl(): string | null {
  return storageConfig().signerUrl;
}

/**
 * Whether the files are in S3 (AWS14). The CFDI upload then goes straight to
 * S3 with presigned URLs instead of through the function.
 */
export function filesOnAws(): boolean {
  return storageConfig().backend === 'aws';
}
