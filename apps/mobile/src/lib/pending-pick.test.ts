import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const saved = vi.hoisted(() => new Map<string, string>());
const platform = vi.hoisted(() => ({ OS: 'android' }));
vi.mock('react-native', () => ({ Platform: platform }));
vi.mock('expo-image-picker', () => ({ getPendingResultAsync: vi.fn() }));
const files = vi.hoisted(() => [] as { uri: string; size: number; modificationTime: number }[]);
vi.mock('expo-file-system', () => {
  class File {
    constructor(readonly entry: (typeof files)[number]) {}
    get uri() {
      return this.entry.uri;
    }
    get size() {
      return this.entry.size;
    }
    get modificationTime() {
      return this.entry.modificationTime;
    }
  }
  class Directory {
    exists = true;
    list = () => files.map((entry) => new File(entry));
  }
  return { File, Directory, Paths: { cache: 'cache' } };
});
vi.mock('expo-image-manipulator', () => ({
  ImageManipulator: {
    manipulate: () => ({ renderAsync: async () => ({ width: 4000, height: 3000 }) }),
  },
}));
const account = vi.hoisted(() => ({ id: 'user-1' }));
vi.mock('./supabase', () => ({
  storedSupabaseSession: async () => null,
  supabase: {
    auth: { getSession: async () => ({ data: { session: { user: { id: account.id } } } }) },
  },
}));
vi.mock('./secure-store', () => ({
  tripQueueStorage: {
    getItem: async (key: string) => saved.get(key) ?? null,
    setItem: async (key: string, value: string) => void saved.set(key, value),
    removeItem: async (key: string) => void saved.delete(key),
  },
}));

import * as ImagePicker from 'expo-image-picker';

import { resumePick, withPendingPick, type RecoveredPick } from './pending-pick';

const details = z.object({ stage: z.string() });
const asset = { uri: 'file:///cache/photo.jpg', width: 10, height: 10 };
const never = new Promise<never>(() => undefined);
type Pick = RecoveredPick<{ stage: string }>;

/** The app ended with the picker open: `open` never came back. */
async function endedWhileOpen(owner = 'evidence:1') {
  void withPendingPick(owner, { stage: 'pickup' }, () => never);
  await vi.waitFor(() => expect(saved.size).toBe(1));
}

/** What the screen of `owner` gets, answering whether it is done with it. */
async function resume(owner = 'evidence:1', done = true): Promise<Pick | null> {
  const use = vi.fn(async (_pick: Pick) => done);
  await resumePick(owner, details, use);
  return use.mock.calls[0]?.[0] ?? null;
}

describe('a photo taken while Android ended the app (X9)', () => {
  beforeEach(() => {
    saved.clear();
    files.length = 0;
    platform.OS = 'android';
    account.id = 'user-1';
    vi.useRealTimers();
    vi.mocked(ImagePicker.getPendingResultAsync).mockReset();
    vi.mocked(ImagePicker.getPendingResultAsync).mockResolvedValueOnce({
      canceled: false,
      assets: [asset],
    });
    vi.mocked(ImagePicker.getPendingResultAsync).mockResolvedValue(null);
  });
  const nothingHanded = () => vi.mocked(ImagePicker.getPendingResultAsync).mockReset();

  it('comes back once, with what it was for', async () => {
    await endedWhileOpen();
    const pick = await resume();
    expect(pick?.asset).toEqual(asset);
    expect(pick?.details).toEqual({ stage: 'pickup' });
    expect(await resume()).toBeNull();
  });

  it('stays until the screen is done with it, as without a connection', async () => {
    await endedWhileOpen();
    expect((await resume('evidence:1', false))?.asset).toEqual(asset);
    // The picker hands it over only once: this one is the copy that was kept.
    expect((await resume())?.asset).toEqual(asset);
    expect(saved.size).toBe(0);
  });

  it('is not sent twice when two effects ask at once', async () => {
    await endedWhileOpen();
    const [first, second] = await Promise.all([resume(), resume()]);
    expect(first).not.toBeNull();
    expect(second).toBeNull();
  });

  it('is never handed to another account of the same phone', async () => {
    await endedWhileOpen('chat:1');
    account.id = 'user-2';
    expect(await resume('chat:1')).toBeNull();
    account.id = 'user-1';
    expect(await resume('chat:1')).not.toBeNull();
  });

  it('is the one the camera left in the cache when the process just ended', async () => {
    nothingHanded();
    const before = Date.now() - 60_000;
    await endedWhileOpen();
    const after = Date.now() + 1_000;
    files.push(
      { uri: 'file:///old.jpeg', size: 10, modificationTime: before },
      { uri: 'file:///empty.jpeg', size: 0, modificationTime: after + 1 },
      { uri: 'file:///photo.jpeg', size: 10, modificationTime: after },
    );
    expect((await resume())?.asset).toEqual({
      uri: 'file:///photo.jpeg',
      width: 4000,
      height: 3000,
    });
  });

  it('is nothing when the camera closed without a photo', async () => {
    nothingHanded();
    await endedWhileOpen();
    files.push({ uri: 'file:///empty.jpeg', size: 0, modificationTime: Date.now() + 1_000 });
    expect(await resume()).toBeNull();
    expect(saved.size).toBe(0);
  });

  it('waits for the screen that asked for it', async () => {
    await endedWhileOpen();
    expect(await resume('chat:1')).toBeNull();
    expect(ImagePicker.getPendingResultAsync).not.toHaveBeenCalled();
    expect(await resume()).not.toBeNull();
  });

  it('leaves nothing behind when the picker comes back, or fails', async () => {
    expect(await withPendingPick('evidence:1', {}, async () => 'photo')).toBe('photo');
    expect(saved.size).toBe(0);
    await expect(
      withPendingPick('evidence:1', {}, () => Promise.reject(new Error('no camera'))),
    ).rejects.toThrow('no camera');
    expect(saved.size).toBe(0);
  });

  it('is dropped when it is too old', async () => {
    await endedWhileOpen();
    vi.useFakeTimers({ now: Date.now() + 2 * 60 * 60 * 1000, toFake: ['Date'] });
    expect(await resume()).toBeNull();
    expect(saved.size).toBe(0);
  });

  it('writes nothing on an iPhone, which keeps the app alive', async () => {
    platform.OS = 'ios';
    await withPendingPick('evidence:1', {}, async () => {
      expect(saved.size).toBe(0);
    });
    expect(await resume()).toBeNull();
  });
});
