import { Directory, File as LocalFile, Paths } from 'expo-file-system';
import { ImageManipulator } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { z } from 'zod';

import { tripQueueStorage } from './secure-store';

// Android may end the app while the camera or the gallery is open, to free
// memory (X9). The photo is not lost: expo-image-picker hands it over once the
// app starts again (getPendingResultAsync) when Android closed the app in
// order, and when it just ended the process the camera still left the photo in
// the folder of the picker. What the photo was for is lost, so it is written
// down before the picker opens, and the screen that asked for it picks it up
// when it shows again. iOS keeps the app alive: there nothing is written.

const KEY = 'transport.pending_pick';
/** Where expo-image-picker asks the camera to write, inside the cache. */
const PICKER_FOLDER = 'ImagePicker';
/** An older one is dropped: nobody expects that photo to appear any more. */
const MAX_AGE_MS = 60 * 60 * 1000;

const stored = z.object({
  /** Which screen asked, and for what: e.g. `evidence:<trip>`. */
  owner: z.string(),
  /** When the picker opened. */
  openedAt: z.iso.datetime({ offset: true }),
  /** What that screen needs to finish; it checks it again (`details`). */
  details: z.unknown(),
});

export interface RecoveredPick<T> {
  asset: ImagePicker.ImagePickerAsset;
  openedAt: string;
  details: T;
}

/** Opens the camera or the gallery with what its photo is for written down. */
export async function withPendingPick<T>(
  owner: string,
  details: unknown,
  open: () => Promise<T>,
): Promise<T> {
  if (Platform.OS !== 'android') return open();
  const value = JSON.stringify({ owner, openedAt: new Date().toISOString(), details });
  // Without it the photo is still taken; only a restart would lose it.
  await tripQueueStorage.setItem(KEY, value).catch(() => undefined);
  try {
    return await open();
  } finally {
    await tripQueueStorage.removeItem(KEY).catch(() => undefined);
  }
}

/**
 * The photo the camera wrote since `openedAt`, or null. A camera that was
 * closed without a photo leaves an empty file.
 */
async function cameraFile(openedAt: number): Promise<ImagePicker.ImagePickerAsset | null> {
  const folder = new Directory(Paths.cache, PICKER_FOLDER);
  if (!folder.exists) return null;
  const writtenAt = (file: LocalFile) => file.modificationTime ?? 0;
  const [photo] = folder
    .list()
    .filter((entry) => entry instanceof LocalFile)
    .filter((file) => (file.size ?? 0) > 0 && writtenAt(file) >= openedAt)
    .sort((a, b) => writtenAt(b) - writtenAt(a));
  if (!photo) return null;
  const { width, height } = await ImageManipulator.manipulate(photo.uri).renderAsync();
  return { uri: photo.uri, width, height, type: 'image', mimeType: 'image/jpeg' };
}

/**
 * The photo of `owner` that was taken when Android ended the app, or null.
 * Each one is handed over once. Never throws.
 */
export async function recoverPick<T>(
  owner: string,
  details: z.ZodType<T>,
): Promise<RecoveredPick<T> | null> {
  if (Platform.OS !== 'android') return null;
  try {
    const raw = await tripQueueStorage.getItem(KEY);
    if (!raw) return null;
    const pick = stored.safeParse(JSON.parse(raw) as unknown);
    if (pick.success && pick.data.owner !== owner) {
      // Another screen's: it waits for it, unless it is too old by now.
      if (Date.now() - Date.parse(pick.data.openedAt) <= MAX_AGE_MS) return null;
    }
    await tripQueueStorage.removeItem(KEY);
    if (!pick.success || pick.data.owner !== owner) return null;
    if (Date.now() - Date.parse(pick.data.openedAt) > MAX_AGE_MS) return null;
    const known = details.safeParse(pick.data.details);
    if (!known.success) return null;
    const result = await ImagePicker.getPendingResultAsync();
    const handed = result && 'assets' in result && !result.canceled ? result.assets[0] : undefined;
    const asset = handed ?? (await cameraFile(Date.parse(pick.data.openedAt)));
    return asset ? { asset, openedAt: pick.data.openedAt, details: known.data } : null;
  } catch {
    return null;
  }
}
