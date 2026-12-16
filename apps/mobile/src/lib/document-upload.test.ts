import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  (globalThis as { __DEV__?: boolean }).__DEV__ = false;
});
vi.mock('expo-crypto', () => ({ randomUUID: () => 'random' }));
vi.mock('expo-document-picker', () => ({}));
vi.mock('expo-image-picker', () => ({}));
vi.mock('expo-image-manipulator', () => ({ ImageManipulator: {}, SaveFormat: {} }));
vi.mock('expo-file-system', () => ({
  File: class {
    arrayBuffer = async () => new ArrayBuffer(1);
  },
  Paths: {},
}));
vi.mock('./pending-pick', () => ({ resumePick: vi.fn(), withPendingPick: vi.fn() }));
const upload = vi.hoisted(() => vi.fn());
vi.mock('./file-storage', () => ({ fileStorage: () => ({ from: () => ({ upload }) }) }));

import { uploadDocument } from './document-upload';
import type { Supabase } from './supabase';

const FILE_ID = '7f1c2a8e-4b6d-4c3e-9a1f-2d5e6f708192';
const COMPANY_ID = '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed';
const input = {
  companyId: COMPANY_ID,
  ownerType: 'company' as const,
  ownerId: COMPANY_ID,
  requirementId: 'req-ine',
  file: { uri: 'file:///photo.jpg', mimeType: 'image/jpeg', name: null, size: 1 },
  expiresOn: undefined,
  fileId: FILE_ID,
};
const rpc = vi.fn();
const found = vi.fn();
const eq = vi.fn(() => ({ maybeSingle: found }));
const client = { rpc, from: () => ({ select: () => ({ eq }) }) } as unknown as Supabase;

describe('sending a document again after a lost answer (X9)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    upload.mockResolvedValue({ error: null });
  });

  it('names the file with the id it was given', async () => {
    rpc.mockResolvedValue({ data: 'doc-1', error: null });
    expect(await uploadDocument(client, input)).toBe('doc-1');
    expect(upload.mock.calls[0]?.[0]).toBe(`${COMPANY_ID}/company/${COMPANY_ID}/${FILE_ID}.jpg`);
  });

  it('is the document the first attempt made, not a second one', async () => {
    upload.mockResolvedValue({ error: { statusCode: '409', message: 'The resource exists' } });
    rpc.mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate key' } });
    found.mockResolvedValue({ data: { id: 'doc-1' }, error: null });
    expect(await uploadDocument(client, input)).toBe('doc-1');
    expect(eq).toHaveBeenCalledWith(
      'storage_path',
      `${COMPANY_ID}/company/${COMPANY_ID}/${FILE_ID}.jpg`,
    );
  });

  it('still fails when the server refuses it', async () => {
    const refusal = { code: '42501', message: 'owner does not belong to the caller company' };
    rpc.mockResolvedValue({ data: null, error: refusal });
    await expect(uploadDocument(client, input)).rejects.toBe(refusal);
  });
});
