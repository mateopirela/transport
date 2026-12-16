import { beforeEach, describe, expect, it, vi } from 'vitest';

// capturePhoto with the native modules replaced: only its outcome matters here.
vi.hoisted(() => {
  (globalThis as { __DEV__?: boolean }).__DEV__ = false;
});
vi.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: vi.fn(),
  launchCameraAsync: vi.fn(),
}));
vi.mock('expo-file-system', () => ({ Directory: vi.fn(), File: vi.fn(), Paths: {} }));
vi.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digest: vi.fn(),
  randomUUID: () => '00000000-0000-4000-8000-000000000000',
}));
vi.mock('./document-upload', () => ({
  compressPhoto: vi.fn(),
  fakeCamera: false,
  fakeCameraAsset: vi.fn(),
}));
vi.mock('./location', () => ({ currentPosition: vi.fn() }));
vi.mock('./pending-pick', () => ({
  withPendingPick: (_owner: string, _details: unknown, open: () => unknown) => open(),
  recoverPick: vi.fn(),
}));

import * as ImagePicker from 'expo-image-picker';

import { capturePhoto } from './evidence-api';
import { currentPosition } from './location';

const input = {
  tripId: '7f1c2a8e-4b6d-4c3e-9a1f-2d5e6f708192',
  stage: 'pickup' as const,
  incidentId: null,
};

describe('capturePhoto', () => {
  beforeEach(() => {
    vi.mocked(ImagePicker.requestCameraPermissionsAsync).mockResolvedValue({
      granted: true,
    } as ImagePicker.CameraPermissionResponse);
  });

  it('fails, instead of throwing, when the camera cannot open (iOS simulator, F14)', async () => {
    vi.mocked(ImagePicker.launchCameraAsync).mockRejectedValue(
      new Error('Camera not available on simulator'),
    );
    await expect(capturePhoto(input)).resolves.toEqual({ status: 'failed' });
  });

  it('is cancelled when the operator closes the camera', async () => {
    vi.mocked(ImagePicker.launchCameraAsync).mockResolvedValue({ canceled: true, assets: null });
    await expect(capturePhoto(input)).resolves.toEqual({ status: 'cancelled' });
  });

  it('is denied without camera permission, and never opens the camera', async () => {
    vi.mocked(ImagePicker.requestCameraPermissionsAsync).mockResolvedValue({
      granted: false,
    } as ImagePicker.CameraPermissionResponse);
    vi.mocked(ImagePicker.launchCameraAsync).mockClear();
    await expect(capturePhoto(input)).resolves.toEqual({ status: 'denied' });
    expect(ImagePicker.launchCameraAsync).not.toHaveBeenCalled();
  });

  it('asks for the location before the photo of the load, and does not open the camera without it (D59)', async () => {
    vi.mocked(ImagePicker.launchCameraAsync).mockClear();
    for (const reason of ['denied', 'unavailable'] as const) {
      vi.mocked(currentPosition).mockResolvedValueOnce({ ok: false, reason });
      await expect(capturePhoto({ ...input, needsLocation: true })).resolves.toEqual({
        status: 'no_location',
        reason,
      });
    }
    // It may show the system prompt: the location is not optional here.
    expect(currentPosition).toHaveBeenLastCalledWith();
    vi.mocked(currentPosition).mockRejectedValueOnce(new Error('services off'));
    await expect(capturePhoto({ ...input, needsLocation: true })).resolves.toEqual({
      status: 'no_location',
      reason: 'unavailable',
    });
    expect(ImagePicker.launchCameraAsync).not.toHaveBeenCalled();
  });

  it('opens the camera once there is a location, and any other photo without asking', async () => {
    vi.mocked(ImagePicker.launchCameraAsync).mockClear();
    vi.mocked(ImagePicker.launchCameraAsync).mockResolvedValue({ canceled: true, assets: null });
    vi.mocked(currentPosition).mockResolvedValueOnce({
      ok: true,
      position: { lat: 25.77, lng: -100.17, accuracyM: 5 },
    });
    await expect(capturePhoto({ ...input, needsLocation: true })).resolves.toEqual({
      status: 'cancelled',
    });
    vi.mocked(currentPosition).mockClear();
    await expect(capturePhoto(input)).resolves.toEqual({ status: 'cancelled' });
    expect(currentPosition).not.toHaveBeenCalled();
    expect(ImagePicker.launchCameraAsync).toHaveBeenCalledTimes(2);
  });
});
