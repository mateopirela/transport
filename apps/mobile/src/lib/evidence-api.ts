import { EVIDENCE_STAGES, toHex, type EvidenceStage } from '@transport/shared';
import { CryptoDigestAlgorithm, digest, randomUUID } from 'expo-crypto';
import { Directory, File as LocalFile, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';

import { z } from 'zod';

import { compressPhoto, fakeCamera, fakeCameraAsset } from './document-upload';
import {
  evidenceRpcArgs,
  isDuplicateUpload,
  MissingPhotoFileError,
  photoStoragePath,
  type QueuedPhoto,
} from './evidence-queue';
import { currentPosition, type PositionResult } from './location';
import { resumePick, withPendingPick } from './pending-pick';
import type { Supabase } from './supabase';
import { fileStorage } from './file-storage';

// Capturing and uploading the operator's evidence photos (B23). Photos come
// only from the camera (never the gallery, so no old photo passes as today's),
// are compressed once, hashed and kept in the app's documents folder until
// the server registers them.

function evidenceFolder(): Directory {
  const folder = new Directory(Paths.document, 'evidence');
  if (!folder.exists) folder.create({ intermediates: true, idempotent: true });
  return folder;
}

function photoFile(fileName: string): LocalFile {
  return new LocalFile(evidenceFolder(), fileName);
}

/** Local URI of a queued photo (thumbnails), or null when its file is gone. */
export function photoUri(item: Pick<QueuedPhoto, 'fileName'>): string | null {
  try {
    const file = photoFile(item.fileName);
    return file.exists ? file.uri : null;
  } catch {
    return null;
  }
}

/** Deletes the local file of a photo that no longer needs it. Never throws. */
export function deletePhotoFile(item: Pick<QueuedPhoto, 'fileName'>): void {
  try {
    const file = photoFile(item.fileName);
    if (file.exists) file.delete();
  } catch {
    // A leftover file only takes space; the next capture does not depend on it.
  }
}

/** The photo the operator took, or undefined when they cancelled. */
async function takeCameraPhoto(): Promise<ImagePicker.ImagePickerAsset | undefined> {
  if (fakeCamera) return fakeCameraAsset();
  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ['images'],
    quality: 1,
    exif: false,
  });
  return result.canceled ? undefined : result.assets[0];
}

export type ChatPhotoOutcome =
  | { status: 'captured'; uri: string }
  | { status: 'cancelled' }
  | { status: 'denied' }
  | { status: 'failed' };

/**
 * A photo for the chat (H1, "Enviar foto"): from the camera only, like the
 * evidence (the stand-in camera in E2E builds), compressed to a JPEG in the
 * cache. Never throws.
 */
export async function takeChatPhoto(
  conversationId: string,
  messageId: string,
): Promise<ChatPhotoOutcome> {
  try {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return { status: 'denied' };
    const asset = await withPendingPick(
      chatOwner(conversationId),
      { messageId } satisfies z.output<typeof chatDetails>,
      takeCameraPhoto,
    );
    if (!asset) return { status: 'cancelled' };
    const compressed = await compressPhoto(asset);
    return { status: 'captured', uri: compressed.uri };
  } catch {
    return { status: 'failed' };
  }
}

const chatOwner = (conversationId: string) => `chat:${conversationId}`;

/** What a chat photo keeps: the id of its message, so a repeated one is the same (send_message). */
const chatDetails = z.object({ messageId: z.uuid() });

/**
 * Finishes the chat photo taken when Android ended the app with the camera
 * open (X9); `finish` answers whether its message went (resumePick).
 */
export function resumeChatPhoto(
  conversationId: string,
  finish: (photo: ChatPhotoOutcome, messageId: string) => Promise<boolean>,
): Promise<void> {
  return resumePick(chatOwner(conversationId), chatDetails, async ({ asset, details }) =>
    finish({ status: 'captured', uri: (await compressPhoto(asset)).uri }, details.messageId),
  );
}

export type CaptureOutcome =
  | { status: 'captured'; photo: QueuedPhoto }
  /** Only with `needsLocation`: the camera was not opened. */
  | { status: 'no_location'; reason: 'denied' | 'unavailable' }
  | { status: 'cancelled' }
  | { status: 'denied' }
  | { status: 'failed' };

/**
 * Takes a photo with the camera for a stage of a trip. The time is the
 * moment the shutter returned; the place is the current fix when there is one
 * (GPS works offline). With `needsLocation` (the "Foto de la carga", D59) the
 * place comes first: without one the camera does not open. The hash covers the exact bytes that will be uploaded.
 */
export async function capturePhoto(input: {
  tripId: string;
  stage: EvidenceStage;
  incidentId: string | null;
  /** Key of the report of an incident still on the phone (F7). */
  incidentKey?: string | null;
  needsLocation?: boolean;
}): Promise<CaptureOutcome> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) return { status: 'denied' };
  let before: PositionResult | null = null;
  if (input.needsLocation) {
    before = await currentPosition().catch(() => ({ ok: false, reason: 'unavailable' }) as const);
    if (!before.ok) return { status: 'no_location', reason: before.reason };
  }
  let asset: ImagePicker.ImagePickerAsset | undefined;
  const details: CaptureDetails = {
    stage: input.stage,
    incidentId: input.incidentId,
    incidentKey: input.incidentKey ?? null,
    position: before?.ok ? before.position : null,
  };
  try {
    asset = await withPendingPick(pendingOwner(input.tripId), details, takeCameraPhoto);
  } catch {
    // No camera on the device (or it failed to open): say so, never hang.
    return { status: 'failed' };
  }
  if (!asset) return { status: 'cancelled' };
  return keepPhoto(input.tripId, details, asset, new Date().toISOString());
}

/** What a photo is for, written down while the camera is open (pending-pick.ts). */
const captureDetails = z.object({
  stage: z.enum(EVIDENCE_STAGES),
  incidentId: z.uuid().nullable(),
  incidentKey: z.uuid().nullable(),
  /** Where the phone was before the camera opened, when the photo asks for it (D59). */
  position: z
    .object({ lat: z.number(), lng: z.number(), accuracyM: z.number().nullable() })
    .nullable(),
});
type CaptureDetails = z.output<typeof captureDetails>;

const pendingOwner = (tripId: string) => `evidence:${tripId}`;

/**
 * Finishes the photo of a trip taken when Android ended the app with the
 * camera open (X9): `finish` gets it ready for the queue, with the incident it
 * belongs to, and answers whether the queue has it (resumePick). Its time is
 * when the file was written, not when the app came back.
 */
export function resumePhoto(
  tripId: string,
  finish: (outcome: CaptureOutcome) => Promise<boolean>,
): Promise<void> {
  return resumePick(pendingOwner(tripId), captureDetails, async ({ asset, openedAt, details }) =>
    finish(await keepPhoto(tripId, details, asset, writtenAt(asset.uri, openedAt))),
  );
}

/** When a file was written, as long as it is after `openedAt`; else now. */
function writtenAt(uri: string, openedAt: string): string {
  const now = Date.now();
  let written: number | null | undefined;
  try {
    written = new LocalFile(uri).modificationTime;
  } catch {
    written = null;
  }
  const valid = typeof written === 'number' && written >= Date.parse(openedAt) && written <= now;
  return new Date(valid && written ? written : now).toISOString();
}

/** Compresses, hashes and keeps a photo in the app's folder, as the queue takes it. */
async function keepPhoto(
  tripId: string,
  { stage, incidentId, incidentKey, position }: CaptureDetails,
  asset: Parameters<typeof compressPhoto>[0],
  capturedAt: string,
): Promise<CaptureOutcome> {
  try {
    // Location is optional for any other photo: never blocks the evidence.
    const [compressed, located] = await Promise.all([
      compressPhoto(asset),
      // The place was just read for the photo of the load: no second wait.
      position ? { ok: true as const, position } : currentPosition({ ask: false }),
    ]);
    const id = randomUUID().toLowerCase();
    const fileName = `${id}.jpg`;
    const target = photoFile(fileName);
    new LocalFile(compressed.uri).moveSync(target);
    const bytes = await target.bytes();
    const sha256 = toHex(await digest(CryptoDigestAlgorithm.SHA256, bytes));
    return {
      status: 'captured',
      photo: {
        id,
        tripId,
        stage,
        incidentId,
        incidentKey,
        fileName,
        sha256,
        capturedAt,
        lat: located.ok ? located.position.lat : null,
        lng: located.ok ? located.position.lng : null,
        attempts: 0,
        nextAttemptAt: null,
      },
    };
  } catch {
    return { status: 'failed' };
  }
}

/**
 * Uploads a queued photo to `{trip}/{stage}/{id}.jpg` and registers it with
 * add_trip_evidence. Safe to repeat: a file that an earlier attempt already
 * uploaded is not uploaded again, and the RPC is idempotent on the path.
 */
export async function uploadPhoto(client: Supabase, item: QueuedPhoto): Promise<void> {
  const file = photoFile(item.fileName);
  if (!file.exists) throw new MissingPhotoFileError('the photo file is gone');
  const path = photoStoragePath(item);
  const bytes = await file.bytes();
  const upload = await fileStorage(client)
    .from('evidence')
    .upload(path, bytes, { contentType: 'image/jpeg', upsert: false });
  if (upload.error && !isDuplicateUpload(upload.error)) throw upload.error;

  const { error } = await client.rpc('add_trip_evidence', evidenceRpcArgs(item, path));
  if (error) throw error;
}
