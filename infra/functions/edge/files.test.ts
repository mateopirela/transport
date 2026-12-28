import {
  DeleteObjectTaggingCommand,
  GetObjectCommand,
  PutObjectTaggingCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { describe, expect, it, vi } from 'vitest';
import { createS3Client, releaseObject } from '../storage-signer/aws.ts';
import { objectStoreFromEnv, s3ObjectStore } from './files.ts';

/** An S3 client whose requests are answered by `answer` (no network). */
function fakeS3(answer: (command: unknown) => unknown): { s3: S3Client; sent: unknown[] } {
  const s3 = createS3Client('us-east-1');
  s3.config.credentials = async () => ({ accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'x' });
  const sent: unknown[] = [];
  s3.send = vi.fn(async (command: unknown) => {
    sent.push(command);
    return answer(command);
  }) as unknown as S3Client['send'];
  return { s3, sent };
}

const body = (bytes: number[]) => ({
  Body: { transformToByteArray: async () => new Uint8Array(bytes) },
});

describe('S3 store of the Edge Functions (AWS14)', () => {
  it('reads at most one byte past the limit and refuses a larger object', async () => {
    const { s3, sent } = fakeS3(() => body([1, 2, 3]));
    const store = s3ObjectStore(s3, 'files');
    expect(await store.read('invoices/a.xml', 3)).toEqual(new Uint8Array([1, 2, 3]));
    const get = sent[0] as GetObjectCommand;
    expect(get).toBeInstanceOf(GetObjectCommand);
    expect(get.input).toMatchObject({ Bucket: 'files', Key: 'invoices/a.xml', Range: 'bytes=0-3' });
    const big = fakeS3(() => body([1, 2, 3, 4]));
    expect(await s3ObjectStore(big.s3, 'files').read('k', 3)).toBeNull();
  });

  it('reads a missing object as null and lets other errors through', async () => {
    const missing = fakeS3(() => {
      throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });
    });
    expect(await s3ObjectStore(missing.s3, 'files').read('k', 10)).toBeNull();
    const denied = fakeS3(() => {
      throw Object.assign(new Error('AccessDenied'), { $metadata: { httpStatusCode: 403 } });
    });
    await expect(s3ObjectStore(denied.s3, 'files').read('k', 10)).rejects.toThrow('AccessDenied');
  });

  it('confirms by removing the tags and releases by putting the pending tag back', async () => {
    const { s3, sent } = fakeS3(() => ({}));
    const store = s3ObjectStore(s3, 'files');
    await store.confirm('invoices/a.xml');
    // Only the storage signer puts it back (a file its bucket refused).
    await releaseObject(s3, 'files', 'invoices/a.xml');
    expect(sent[0]).toBeInstanceOf(DeleteObjectTaggingCommand);
    expect((sent[0] as DeleteObjectTaggingCommand).input).toEqual({
      Bucket: 'files',
      Key: 'invoices/a.xml',
    });
    expect(sent[1]).toBeInstanceOf(PutObjectTaggingCommand);
    expect((sent[1] as PutObjectTaggingCommand).input.Tagging).toEqual({
      TagSet: [{ Key: 'transport-upload', Value: 'pending' }],
    });
  });

  it('signs uploads with the headers the client must send', async () => {
    const { s3 } = fakeS3(() => ({}));
    const upload = await s3ObjectStore(s3, 'files').presignPut({
      key: 'invoices/t/carrier_to_fulmis/x.xml',
      contentType: 'application/xml',
      size: 10,
      owner: 'a8000000-0000-4000-8000-00000000000a',
      expiresIn: 300,
    });
    expect(new URL(upload.url).hostname).toBe('files.s3.us-east-1.amazonaws.com');
    expect(upload.headers['x-amz-tagging']).toBe('transport-upload=pending');
  });

  it('exists only when CDK set FILES_BUCKET', () => {
    expect(objectStoreFromEnv({}, 'us-east-1')).toBeUndefined();
    expect(objectStoreFromEnv({ FILES_BUCKET: 'files' }, 'us-east-1')).toBeDefined();
  });
});
