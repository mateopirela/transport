import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

/**
 * Voice session for the operator assistant.
 *
 * Phase 2 ships a push-to-talk transport (record -> upload -> text reply -> speak).
 * Phase 3 swaps in a realtime transport behind the same `VoiceTransport` interface,
 * so the hook and the UI do not change.
 *
 * The session is foreground-only: when the app leaves the foreground, anything in
 * progress is cancelled and the microphone is released.
 * UI copy is not defined here; the hook exposes status and error codes and the
 * component maps them to texts in `packages/shared/src/copy/operator-assistant.ts`.
 */

export type VoiceStatus = 'idle' | 'requesting-permission' | 'listening' | 'processing' | 'speaking' | 'error';

export type VoicePermission = 'undetermined' | 'granted' | 'denied';

export type VoiceErrorCode = 'permission_denied' | 'unavailable' | 'recording_failed' | 'playback_failed';

export type VoiceUtterance =
  | { kind: 'audio'; uri: string; mimeType?: string }
  | { kind: 'text'; text: string };

export interface VoiceTransport {
  getPermission(): Promise<VoicePermission>;
  requestPermission(): Promise<VoicePermission>;
  startListening(): Promise<void>;
  /** Stops recording and returns what was captured (null if nothing usable). */
  stopListening(): Promise<VoiceUtterance | null>;
  /** Stops recording and discards the capture. Must be safe to call when idle. */
  cancelListening(): Promise<void>;
  /** Resolves when the text has been spoken completely or was stopped. */
  speak(text: string): Promise<void>;
  /** Must be safe to call when idle. */
  stopSpeaking(): Promise<void>;
}

export class VoiceSessionError extends Error {
  readonly code: VoiceErrorCode;

  constructor(code: VoiceErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'VoiceSessionError';
    this.code = code;
  }
}

export interface UseVoiceSessionOptions {
  /** Defaults to the push-to-talk transport backed by expo-audio / expo-speech. */
  transport?: VoiceTransport;
  /**
   * Called with the captured utterance. May return a reply text, which is then spoken.
   * Throwing moves the session to the error state.
   */
  onUtterance?: (utterance: VoiceUtterance) => Promise<string | void> | string | void;
}

export interface VoiceSession {
  status: VoiceStatus;
  permission: VoicePermission;
  error: VoiceErrorCode | null;
  isActive: boolean;
  /** Requests microphone permission if needed and starts recording (press to talk). */
  startListening: () => Promise<void>;
  /** Stops recording and sends the utterance to `onUtterance` (release to send). */
  stopListening: () => Promise<void>;
  /** Speaks a reply (for example a text answer from the assistant). */
  speak: (text: string) => Promise<void>;
  /** Cancels whatever is in progress, discarding the capture. */
  cancel: () => Promise<void>;
  /** Alias of `cancel`; ends the session and releases the microphone and speaker. */
  hangUp: () => Promise<void>;
  clearError: () => void;
}

const SPEECH_LANGUAGE = 'es-MX';

interface ExpoRecorderLike {
  uri: string | null;
  prepareToRecordAsync(): Promise<void>;
  record(): void;
  stop(): Promise<void>;
}

interface ExpoAudioLike {
  AudioModule: {
    AudioRecorder: new (options: unknown) => ExpoRecorderLike;
    requestRecordingPermissionsAsync(): Promise<{ granted: boolean }>;
    getRecordingPermissionsAsync(): Promise<{ granted: boolean; canAskAgain?: boolean }>;
  };
  RecordingPresets: { HIGH_QUALITY: unknown };
  setAudioModeAsync(mode: Record<string, unknown>): Promise<void>;
}

interface ExpoSpeechLike {
  speak(
    text: string,
    options: {
      language?: string;
      onDone?: () => void;
      onStopped?: () => void;
      onError?: (error: unknown) => void;
    },
  ): void;
  stop(): Promise<void> | void;
}

async function loadAudio(): Promise<ExpoAudioLike> {
  try {
    return (await import('expo-audio')) as unknown as ExpoAudioLike;
  } catch {
    throw new VoiceSessionError('unavailable', 'expo-audio is not available');
  }
}

async function loadSpeech(): Promise<ExpoSpeechLike> {
  try {
    return (await import('expo-speech')) as unknown as ExpoSpeechLike;
  } catch {
    throw new VoiceSessionError('unavailable', 'expo-speech is not available');
  }
}

function toPermission(result: { granted: boolean; canAskAgain?: boolean }): VoicePermission {
  if (result.granted) return 'granted';
  // Not granted and we can still ask: the user has not decided yet.
  return result.canAskAgain === true ? 'undetermined' : 'denied';
}

/** Push-to-talk transport: records with expo-audio, speaks replies with expo-speech. */
export function createPushToTalkTransport(): VoiceTransport {
  let recorder: ExpoRecorderLike | null = null;

  async function resetAudioMode(audio: ExpoAudioLike): Promise<void> {
    try {
      await audio.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    } catch {
      // Best effort: releasing the audio mode must never throw.
    }
  }

  return {
    async getPermission() {
      const audio = await loadAudio();
      return toPermission(await audio.AudioModule.getRecordingPermissionsAsync());
    },

    async requestPermission() {
      const audio = await loadAudio();
      const result = await audio.AudioModule.requestRecordingPermissionsAsync();
      return result.granted ? 'granted' : 'denied';
    },

    async startListening() {
      const audio = await loadAudio();
      try {
        await audio.setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        const next = new audio.AudioModule.AudioRecorder(audio.RecordingPresets.HIGH_QUALITY);
        await next.prepareToRecordAsync();
        next.record();
        recorder = next;
      } catch (error) {
        recorder = null;
        await resetAudioMode(audio);
        throw new VoiceSessionError(
          'recording_failed',
          error instanceof Error ? error.message : undefined,
        );
      }
    },

    async stopListening() {
      const active = recorder;
      recorder = null;
      if (!active) return null;
      const audio = await loadAudio();
      try {
        await active.stop();
        const uri = active.uri;
        return uri ? { kind: 'audio', uri, mimeType: 'audio/mp4' } : null;
      } catch (error) {
        throw new VoiceSessionError(
          'recording_failed',
          error instanceof Error ? error.message : undefined,
        );
      } finally {
        await resetAudioMode(audio);
      }
    },

    async cancelListening() {
      const active = recorder;
      recorder = null;
      if (!active) return;
      try {
        await active.stop();
      } catch {
        // Discarding the capture: stop errors are irrelevant.
      }
      try {
        await resetAudioMode(await loadAudio());
      } catch {
        // Module missing: nothing to reset.
      }
    },

    async speak(text) {
      const speech = await loadSpeech();
      await new Promise<void>((resolve, reject) => {
        speech.speak(text, {
          language: SPEECH_LANGUAGE,
          onDone: () => resolve(),
          onStopped: () => resolve(),
          onError: (error) =>
            reject(
              new VoiceSessionError(
                'playback_failed',
                error instanceof Error ? error.message : undefined,
              ),
            ),
        });
      });
    },

    async stopSpeaking() {
      try {
        const speech = await loadSpeech();
        await speech.stop();
      } catch {
        // Nothing to stop.
      }
    },
  };
}

function toErrorCode(error: unknown): VoiceErrorCode {
  if (error instanceof VoiceSessionError) return error.code;
  return 'unavailable';
}

export function useVoiceSession(options: UseVoiceSessionOptions = {}): VoiceSession {
  const { transport: providedTransport, onUtterance } = options;

  const defaultTransport = useMemo(
    () => (providedTransport ? null : createPushToTalkTransport()),
    [providedTransport],
  );
  const transport = (providedTransport ?? defaultTransport) as VoiceTransport;

  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [permission, setPermission] = useState<VoicePermission>('undetermined');
  const [error, setError] = useState<VoiceErrorCode | null>(null);

  // Each cancel/new action bumps the token so stale async continuations are ignored.
  const tokenRef = useRef(0);
  const statusRef = useRef<VoiceStatus>('idle');
  const mountedRef = useRef(true);
  const onUtteranceRef = useRef(onUtterance);
  onUtteranceRef.current = onUtterance;

  const updateStatus = useCallback((next: VoiceStatus) => {
    statusRef.current = next;
    if (mountedRef.current) setStatus(next);
  }, []);

  const fail = useCallback(
    (code: VoiceErrorCode) => {
      if (mountedRef.current) setError(code);
      updateStatus('error');
    },
    [updateStatus],
  );

  const speakInternal = useCallback(
    async (text: string, token: number) => {
      updateStatus('speaking');
      try {
        await transport.speak(text);
      } catch (e) {
        if (token === tokenRef.current) fail(toErrorCode(e));
        return;
      }
      if (token === tokenRef.current) updateStatus('idle');
    },
    [fail, transport, updateStatus],
  );

  const startListening = useCallback(async () => {
    const current = statusRef.current;
    if (current === 'listening' || current === 'requesting-permission' || current === 'processing') {
      return;
    }
    const token = ++tokenRef.current;
    if (mountedRef.current) setError(null);

    // Barge-in: starting to talk interrupts any spoken reply.
    if (current === 'speaking') await transport.stopSpeaking();

    try {
      let granted = permission === 'granted';
      if (!granted) {
        updateStatus('requesting-permission');
        const known = await transport.getPermission();
        const resolved = known === 'granted' ? known : await transport.requestPermission();
        if (token !== tokenRef.current) return;
        if (mountedRef.current) setPermission(resolved);
        granted = resolved === 'granted';
      }
      if (!granted) {
        fail('permission_denied');
        return;
      }
      await transport.startListening();
      if (token !== tokenRef.current) {
        // Cancelled while the microphone was starting.
        await transport.cancelListening();
        return;
      }
      updateStatus('listening');
    } catch (e) {
      if (token === tokenRef.current) fail(toErrorCode(e));
    }
  }, [fail, permission, transport, updateStatus]);

  const stopListening = useCallback(async () => {
    if (statusRef.current !== 'listening') return;
    const token = ++tokenRef.current;
    updateStatus('processing');
    try {
      const utterance = await transport.stopListening();
      if (token !== tokenRef.current) return;
      if (!utterance) {
        updateStatus('idle');
        return;
      }
      const reply = await onUtteranceRef.current?.(utterance);
      if (token !== tokenRef.current) return;
      if (typeof reply === 'string' && reply.trim().length > 0) {
        await speakInternal(reply, token);
        return;
      }
      updateStatus('idle');
    } catch (e) {
      if (token === tokenRef.current) fail(toErrorCode(e));
    }
  }, [fail, speakInternal, transport, updateStatus]);

  const speak = useCallback(
    async (text: string) => {
      if (text.trim().length === 0) return;
      if (statusRef.current === 'listening') return;
      const token = ++tokenRef.current;
      if (mountedRef.current) setError(null);
      await speakInternal(text, token);
    },
    [speakInternal],
  );

  const cancel = useCallback(async () => {
    tokenRef.current += 1;
    updateStatus('idle');
    if (mountedRef.current) setError(null);
    await Promise.all([transport.cancelListening(), transport.stopSpeaking()]).catch(() => undefined);
  }, [transport, updateStatus]);

  const clearError = useCallback(() => {
    if (mountedRef.current) setError(null);
    if (statusRef.current === 'error') updateStatus('idle');
  }, [updateStatus]);

  // Foreground-only: release the microphone and speaker as soon as the app is not active.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state !== 'active' && statusRef.current !== 'idle') {
        void cancel();
      }
    });
    return () => subscription.remove();
  }, [cancel]);

  // Release everything on unmount.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      tokenRef.current += 1;
      statusRef.current = 'idle';
      void Promise.all([transport.cancelListening(), transport.stopSpeaking()]).catch(() => undefined);
    };
  }, [transport]);

  return {
    status,
    permission,
    error,
    isActive: status === 'listening' || status === 'processing' || status === 'speaking',
    startListening,
    stopListening,
    speak,
    cancel,
    hangUp: cancel,
    clearError,
  };
}