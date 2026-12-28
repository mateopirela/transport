import { Directory, File as LocalFile, Paths } from 'expo-file-system';
import { ImageManipulator } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { z } from 'zod';

import { tripQueueStorage } from './secure-store';
import { storedSupabaseSession, supabase } from './supabase';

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

const photoAsset = z.object({ uri: z.string(), width: z.number(), height: z.number() });
type PhotoAsset = z.output<typeof photoAsset>;

const stored = z.object({
  /** The account that opened the picker: nobody else on this phone gets its photo. */
  userId: z.string(),
  /** Which screen asked, and for what: e.g. `evidence:<trip>`. */
  owner: z.string(),
  /** When the picker opened. */
  openedAt: z.iso.datetime({ offset: true }),
  /** What that screen needs to finish; it checks it again (`details`). */
  details: z.unknown(),
  /** The photo, once it was found and while it is not done with. */
  asset: photoAsset.optional(),
});

async function currentUserId(): Promise<string | null> {
  const session = await supabase?.auth.getSession();
  return session?.data.session?.user.id ?? (await storedSupabaseSession())?.user.id ?? null;
}

export interface RecoveredPick<T> {
  asset: PhotoAsset;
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
  try {
    const userId = await currentUserId();
    const value = { userId, owner, openedAt: new Date().toISOString(), details };
    await tripQueueStorage.setItem(KEY, JSON.stringify(value));
  } catch {
    // Without it the photo is still taken; only a restart would lose it.
  }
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
async function cameraFile(openedAt: number): Promise<PhotoAsset | null> {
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
  return { uri: photo.uri, width, height };
}

/** Owners whose photo is being finished now, so two effects never send it twice. */
const resuming = new Set<string>();

/**
 * Finishes the photo of `owner` that was taken when Android ended the app, if
 * there is one: `finish` gets it and answers whether it is done with it (kept,
 * sent or refused for good). Otherwise, such as without a connection, it stays
 * for the next time the screen shows. Never throws.
 */
export async function resumePick<T>(
  owner: string,
  details: z.ZodType<T>,
  finish: (pick: RecoveredPick<T>) => Promise<boolean>,
): Promise<void> {
  if (Platform.OS !== 'android' || resuming.has(owner)) return;
  resuming.add(owner);
  try {
    const raw = await tripQueueStorage.getItem(KEY);
    if (!raw) return;
    const parsed = stored.safeParse(JSON.parse(raw) as unknown);
    const pick = parsed.success ? parsed.data : null;
    if (!pick || Date.now() - Date.parse(pick.openedAt) > MAX_AGE_MS) {
      await tripQueueStorage.removeItem(KEY);
      return;
    }
    // Another screen's, or of another account of this phone: never theirs.
    if (pick.owner !== owner || pick.userId !== (await currentUserId())) return;
    const known = details.safeParse(pick.details);
    const asset = known.success ? (pick.asset ?? (await findPhoto(pick.openedAt))) : null;
    if (!known.success || !asset) {
      await tripQueueStorage.removeItem(KEY);
      return;
    }
    // expo-image-picker hands it over only once: kept for another attempt.
    if (!pick.asset) await tripQueueStorage.setItem(KEY, JSON.stringify({ ...pick, asset }));
    const done = await finish({ asset, openedAt: pick.openedAt, details: known.data });
    // A photo asked for meanwhile wrote its own.
    if (done && (await openedAtNow()) === pick.openedAt) await tripQueueStorage.removeItem(KEY);
  } catch {
    // It stays for the next time, until it is too old.
  } finally {
    resuming.delete(owner);
  }
}

async function findPhoto(openedAt: string): Promise<PhotoAsset | null> {
  const result = await ImagePicker.getPendingResultAsync();
  const handed = result && 'assets' in result && !result.canceled ? result.assets[0] : undefined;
  if (!handed) return cameraFile(Date.parse(openedAt));
  return { uri: handed.uri, width: handed.width, height: handed.height };
}

async function openedAtNow(): Promise<string | null> {
  const raw = await tripQueueStorage.getItem(KEY);
  const pick = raw ? stored.safeParse(JSON.parse(raw) as unknown) : null;
  return pick?.success ? pick.data.openedAt : null;
}
