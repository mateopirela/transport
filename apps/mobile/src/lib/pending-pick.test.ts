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
vi.mock('./secure-store', () => ({
  tripQueueStorage: {
    getItem: async (key: string) => saved.get(key) ?? null,
    setItem: async (key: string, value: string) => void saved.set(key, value),
    removeItem: async (key: string) => void saved.delete(key),
  },
}));

import * as ImagePicker from 'expo-image-picker';

import { recoverPick, withPendingPick } from './pending-pick';

const details = z.object({ stage: z.string() });
const asset = { uri: 'file:///cache/photo.jpg', width: 10, height: 10 };
const never = new Promise<never>(() => undefined);

/** The app ended with the picker open: `open` never came back. */
async function endedWhileOpen(owner = 'evidence:1') {
  void withPendingPick(owner, { stage: 'pickup' }, () => never);
  await vi.waitFor(() => expect(saved.size).toBe(1));
}

describe('a photo taken while Android ended the app (X9)', () => {
  beforeEach(() => {
    saved.clear();
    files.length = 0;
    platform.OS = 'android';
    vi.useRealTimers();
    vi.mocked(ImagePicker.getPendingResultAsync).mockReset();
    vi.mocked(ImagePicker.getPendingResultAsync).mockResolvedValue({
      canceled: false,
      assets: [asset],
    });
  });

  it('comes back once, with what it was for', async () => {
    await endedWhileOpen();
    const pick = await recoverPick('evidence:1', details);
    expect(pick?.asset).toEqual(asset);
    expect(pick?.details).toEqual({ stage: 'pickup' });
    expect(await recoverPick('evidence:1', details)).toBeNull();
  });

  it('is the one the camera left in the cache when the process just ended', async () => {
    vi.mocked(ImagePicker.getPendingResultAsync).mockResolvedValue(null);
    const before = Date.now() - 60_000;
    await endedWhileOpen();
    const after = Date.now() + 1_000;
    files.push(
      { uri: 'file:///old.jpeg', size: 10, modificationTime: before },
      { uri: 'file:///empty.jpeg', size: 0, modificationTime: after + 1 },
      { uri: 'file:///photo.jpeg', size: 10, modificationTime: after },
    );
    const pick = await recoverPick('evidence:1', details);
    expect(pick?.asset).toMatchObject({ uri: 'file:///photo.jpeg', width: 4000, height: 3000 });
  });

  it('is nothing when the camera closed without a photo', async () => {
    vi.mocked(ImagePicker.getPendingResultAsync).mockResolvedValue(null);
    await endedWhileOpen();
    files.push({ uri: 'file:///empty.jpeg', size: 0, modificationTime: Date.now() + 1_000 });
    expect(await recoverPick('evidence:1', details)).toBeNull();
  });

  it('waits for the screen that asked for it', async () => {
    await endedWhileOpen();
    expect(await recoverPick('chat:1', details)).toBeNull();
    expect(ImagePicker.getPendingResultAsync).not.toHaveBeenCalled();
    expect(await recoverPick('evidence:1', details)).not.toBeNull();
  });

  it('leaves nothing behind when the picker comes back, or fails', async () => {
    expect(await withPendingPick('evidence:1', {}, async () => 'photo')).toBe('photo');
    expect(saved.size).toBe(0);
    await expect(
      withPendingPick('evidence:1', {}, () => Promise.reject(new Error('no camera'))),
    ).rejects.toThrow('no camera');
    expect(saved.size).toBe(0);
  });

  it('is dropped when it is old, cancelled or not what the screen expects', async () => {
    await endedWhileOpen();
    vi.useFakeTimers({ now: Date.now() + 2 * 60 * 60 * 1000, toFake: ['Date'] });
    expect(await recoverPick('evidence:1', details)).toBeNull();
    expect(saved.size).toBe(0);
    vi.useRealTimers();

    await endedWhileOpen();
    vi.mocked(ImagePicker.getPendingResultAsync).mockResolvedValue({
      canceled: true,
      assets: null,
    });
    expect(await recoverPick('evidence:1', details)).toBeNull();

    await endedWhileOpen();
    expect(await recoverPick('evidence:1', z.object({ other: z.string() }))).toBeNull();
  });

  it('writes nothing on an iPhone, which keeps the app alive', async () => {
    platform.OS = 'ios';
    await withPendingPick('evidence:1', {}, async () => {
      expect(saved.size).toBe(0);
    });
    expect(await recoverPick('evidence:1', details)).toBeNull();
  });
});
