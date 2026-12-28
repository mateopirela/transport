import {
  documentFileIssue,
  documentStoragePath,
  endOfDayInMexicoCity,
  type DocumentFileIssue,
  type DocumentOwnerType,
} from '@transport/shared';
import { randomUUID } from 'expo-crypto';
import * as DocumentPicker from 'expo-document-picker';
import { File as LocalFile, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import { FAKE_PHOTO_SIZE, fakePhotoBase64, isFakeCameraEnabled } from './e2e-camera';
import { isDuplicateUpload } from './evidence-queue';
import { photoResize } from './fleet-forms';
import type { Supabase } from './supabase';
import { fileStorage } from './file-storage';
import { resumePick, withPendingPick } from './pending-pick';
import type { z } from 'zod';

// Picking, compressing and uploading a document from the phone (B18). Photos
// are resized and re-encoded as JPEG (this also turns HEIC into JPEG); PDFs
// are uploaded as they are. The bucket and submit_document check the file
// again on the server.

export interface PickedFile {
  uri: string;
  mimeType: string;
  name: string | null;
  size: number;
}

/** `selfie` is the camera too, opened on the front lens (D44). */
export type PickSource = 'camera' | 'selfie' | 'library' | 'pdf';

export type PickOutcome =
  | { status: 'picked'; file: PickedFile }
  | { status: 'cancelled' }
  | { status: 'denied' }
  | { status: 'invalid'; issue: DocumentFileIssue };

const PHOTO_QUALITY = 0.7;
const UNIQUE_VIOLATION = '23505';

// Development builds only (F14): the iOS simulator has no camera, so with
// EXPO_PUBLIC_E2E_FAKE_CAMERA=1 the camera returns a fixed photo (the
// operator's evidence, B23, and the documents' "Tomar foto", R3).
export const fakeCamera = isFakeCameraEnabled(process.env.EXPO_PUBLIC_E2E_FAKE_CAMERA, __DEV__);

/** The fixed photo of the stand-in camera, as the camera would return it. */
export function fakeCameraAsset(): ImagePicker.ImagePickerAsset {
  const file = new LocalFile(Paths.cache, 'e2e-photo.jpg');
  file.write(fakePhotoBase64(), { encoding: 'base64' });
  return {
    uri: file.uri,
    width: FAKE_PHOTO_SIZE,
    height: FAKE_PHOTO_SIZE,
    type: 'image',
    mimeType: 'image/jpeg',
  };
}

/** Resizes and re-encodes a photo as JPEG in the cache (also used for trip evidence, B23). */
export async function compressPhoto(
  asset: Pick<ImagePicker.ImagePickerAsset, 'uri' | 'width' | 'height' | 'fileName'>,
): Promise<PickedFile> {
  const context = ImageManipulator.manipulate(asset.uri);
  const resize = photoResize(asset.width, asset.height);
  if (resize) context.resize(resize);
  const image = await context.renderAsync();
  const result = await image.saveAsync({ compress: PHOTO_QUALITY, format: SaveFormat.JPEG });
  return {
    uri: result.uri,
    mimeType: 'image/jpeg',
    name: asset.fileName ?? null,
    size: new LocalFile(result.uri).size,
  };
}

async function pickPhoto(
  source: 'camera' | 'selfie' | 'library',
  check: FileCheck,
  purpose: PickPurpose,
): Promise<PickOutcome> {
  const camera = source !== 'library';
  if (camera && fakeCamera) return checked(await compressPhoto(fakeCameraAsset()), check);
  if (camera) {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return { status: 'denied' };
  }
  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'],
    quality: 1,
    ...(source === 'selfie' ? { cameraType: ImagePicker.CameraType.front } : {}),
  };
  const result = await withPendingPick(purpose.owner, purpose.details, () =>
    camera ? ImagePicker.launchCameraAsync(options) : ImagePicker.launchImageLibraryAsync(options),
  );
  const asset = result.canceled ? undefined : result.assets[0];
  if (!asset) return { status: 'cancelled' };
  return checked(await compressPhoto(asset), check);
}

async function pickPdf(check: FileCheck): Promise<PickOutcome> {
  const result = await DocumentPicker.getDocumentAsync({
    type: 'application/pdf',
    copyToCacheDirectory: true,
  });
  const asset = result.canceled ? undefined : result.assets[0];
  if (!asset) return { status: 'cancelled' };
  return checked(
    {
      uri: asset.uri,
      mimeType: asset.mimeType ?? 'application/pdf',
      name: asset.name,
      size: asset.size ?? new LocalFile(asset.uri).size,
    },
    check,
  );
}

/** Who asks for a photo and what for, kept while the picker is open (pending-pick.ts). */
export interface PickPurpose {
  owner: string;
  details: unknown;
}

/** Size and type rules of the bucket the file goes to (documentFileIssue by default). */
export type FileCheck = (file: { size: number; type: string }) => DocumentFileIssue | null;

function checked(file: PickedFile, check: FileCheck): PickOutcome {
  const issue = check({ size: file.size, type: file.mimeType });
  return issue ? { status: 'invalid', issue } : { status: 'picked', file };
}

/**
 * Lets the user pick a photo or a PDF and checks it with `check` (the
 * `documents` bucket rules unless another bucket's are given). `purpose`
 * brings a photo back if Android ends the app meanwhile (resumeDocument).
 */
export function pickDocument(
  source: PickSource,
  purpose: PickPurpose,
  check: FileCheck = documentFileIssue,
): Promise<PickOutcome> {
  return source === 'pdf' ? pickPdf(check) : pickPhoto(source, check, purpose);
}

/**
 * Finishes the photo picked for `owner` when Android ended the app with the
 * camera or the gallery open (X9): `finish` gets it with what it was for, and
 * answers whether it is done with it (resumePick).
 */
export function resumeDocument<T>(
  owner: string,
  details: z.ZodType<T>,
  finish: (picked: PickOutcome, details: T) => Promise<boolean>,
  check: FileCheck = documentFileIssue,
): Promise<void> {
  return resumePick(owner, details, async (pick) =>
    finish(checked(await compressPhoto(pick.asset), check), pick.details),
  );
}

/**
 * Uploads the file under `{company}/{owner_type}/{owner}/{uuid}.{ext}` and
 * registers it with submit_document. `expiresOn` is a calendar day; the
 * document stays valid until the end of that day in Mexico City. Returns the
 * id of the document. With the same `fileId` it is safe to repeat after a lost
 * answer (X9): the path is unique, so the document is never sent twice.
 */
export async function uploadDocument(
  client: Supabase,
  input: {
    companyId: string;
    ownerType: DocumentOwnerType;
    ownerId: string;
    requirementId: string;
    file: PickedFile;
    expiresOn: string | undefined;
    fileId?: string | undefined;
  },
): Promise<string> {
  const { companyId, ownerType, ownerId, requirementId, file, expiresOn } = input;
  const path = documentStoragePath({
    companyId,
    ownerType,
    ownerId,
    fileId: input.fileId ?? randomUUID(),
    mimeType: file.mimeType,
  });
  const bytes = await new LocalFile(file.uri).arrayBuffer();
  const upload = await fileStorage(client)
    .from('documents')
    .upload(path, bytes, { contentType: file.mimeType, upsert: false });
  if (upload.error && !isDuplicateUpload(upload.error)) throw upload.error;

  const { data, error } = await client.rpc('submit_document', {
    p_requirement_id: requirementId,
    p_owner_type: ownerType,
    p_owner_id: ownerId,
    p_storage_path: path,
    ...(file.name ? { p_file_name: file.name } : {}),
    ...(expiresOn ? { p_expires_at: endOfDayInMexicoCity(expiresOn) } : {}),
  });
  if (!error) return data;
  if (error.code !== UNIQUE_VIOLATION) throw error;
  // An earlier attempt registered this very file and its answer was lost.
  const sent = await client.from('documents').select('id').eq('storage_path', path).maybeSingle();
  if (sent.error || !sent.data) throw error;
  return sent.data.id;
}
