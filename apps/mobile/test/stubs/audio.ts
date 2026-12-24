import { vi } from 'vitest';

/**
 * Vitest stub for the native audio modules (expo-audio / expo-speech).
 * Component tests alias the audio module to this file so they never touch
 * native code. Tests can drive the permission state with the `__` helpers.
 */

export type PermissionStatus = 'granted' | 'denied' | 'undetermined';

export interface PermissionResponse {
  granted: boolean;
  canAskAgain: boolean;
  expires: 'never';
  status: PermissionStatus;
}

let permissionStatus: PermissionStatus = 'granted';
let canAskAgain = true;
let recordedUri: string | null = 'file:///mock/recording.m4a';

function currentPermission(): PermissionResponse {
  return {
    granted: permissionStatus === 'granted',
    canAskAgain,
    expires: 'never',
    status: permissionStatus,
  };
}

/** Test helper: set the microphone permission returned by the stub. */
export function __setMicrophonePermission(status: PermissionStatus, options?: { canAskAgain?: boolean }): void {
  permissionStatus = status;
  canAskAgain = options?.canAskAgain ?? true;
}

/** Test helper: set the URI returned by a finished recording (null = none). */
export function __setRecordedUri(uri: string | null): void {
  recordedUri = uri;
}

/** Test helper: restore defaults and clear all mock call history. */
export function __resetAudioStub(): void {
  permissionStatus = 'granted';
  canAskAgain = true;
  recordedUri = 'file:///mock/recording.m4a';
  requestRecordingPermissionsAsync.mockClear();
  getRecordingPermissionsAsync.mockClear();
  setAudioModeAsync.mockClear();
  speak.mockClear();
  stop.mockClear();
}

export const requestRecordingPermissionsAsync = vi.fn(async (): Promise<PermissionResponse> => {
  if (permissionStatus === 'undetermined') {
    permissionStatus = 'granted';
  }
  return currentPermission();
});

export const getRecordingPermissionsAsync = vi.fn(async (): Promise<PermissionResponse> => currentPermission());

export const setAudioModeAsync = vi.fn(async (_mode?: Record<string, unknown>): Promise<void> => undefined);

export const RecordingPresets = {
  HIGH_QUALITY: { extension: '.m4a', sampleRate: 44100, numberOfChannels: 2, bitRate: 128000 },
  LOW_QUALITY: { extension: '.m4a', sampleRate: 16000, numberOfChannels: 1, bitRate: 64000 },
} as const;

export interface AudioRecorderStub {
  isRecording: boolean;
  uri: string | null;
  prepareToRecordAsync: () => Promise<void>;
  record: () => void;
  stop: () => Promise<void>;
  getStatus: () => { isRecording: boolean; url: string | null };
}

export function useAudioRecorder(_options?: unknown): AudioRecorderStub {
  const recorder: AudioRecorderStub = {
    isRecording: false,
    uri: null,
    prepareToRecordAsync: vi.fn(async () => undefined),
    record: vi.fn(() => {
      recorder.isRecording = true;
    }),
    stop: vi.fn(async () => {
      recorder.isRecording = false;
      recorder.uri = recordedUri;
    }),
    getStatus: () => ({ isRecording: recorder.isRecording, url: recorder.uri }),
  };
  return recorder;
}

export interface AudioPlayerStub {
  playing: boolean;
  play: () => void;
  pause: () => void;
  remove: () => void;
  seekTo: (seconds: number) => Promise<void>;
}

export function useAudioPlayer(_source?: unknown): AudioPlayerStub {
  const player: AudioPlayerStub = {
    playing: false,
    play: vi.fn(() => {
      player.playing = true;
    }),
    pause: vi.fn(() => {
      player.playing = false;
    }),
    remove: vi.fn(),
    seekTo: vi.fn(async () => undefined),
  };
  return player;
}

// expo-speech surface, used for spoken replies in the push-to-talk phase.
export const speak = vi.fn((_text: string, options?: { onDone?: () => void }): void => {
  options?.onDone?.();
});

export const stop = vi.fn(async (): Promise<void> => undefined);

export const isSpeakingAsync = vi.fn(async (): Promise<boolean> => false);

export const AudioModule = {
  requestRecordingPermissionsAsync,
  getRecordingPermissionsAsync,
};

export default {
  AudioModule,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  getRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioPlayer,
  speak,
  stop,
  isSpeakingAsync,
};