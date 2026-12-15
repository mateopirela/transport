import {
  createFileStorage,
  resolveStorageConfig,
  type FileStorage,
  type StorageClient,
} from '@transport/shared';

// AWS6: Supabase Storage unless EXPO_PUBLIC_STORAGE_BACKEND=aws and
// EXPO_PUBLIC_STORAGE_SIGNER_URL point to the storage-signer Lambda. Both are
// public and inlined at build time (static process.env access); the user's
// session token authorizes every request.
const config = resolveStorageConfig(
  process.env.EXPO_PUBLIC_STORAGE_BACKEND,
  process.env.EXPO_PUBLIC_STORAGE_SIGNER_URL,
);

export function fileStorage(client: StorageClient): FileStorage {
  return createFileStorage({ client, config });
}

/** Whether the files are in S3 (AWS14): the CFDI then goes straight to S3. */
export const filesOnAws = config.backend === 'aws';
