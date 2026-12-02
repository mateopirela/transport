'use client';

import { Mic, Square } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { Button } from '@/components/ui/button';
import { pipelineCopy } from '@/lib/pipeline/copy';

const c = pipelineCopy.voice;

/** The part of the Web Speech API used here (not in TypeScript's DOM types). */
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
interface RecognitionEvent {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
}
type RecognitionConstructor = new () => Recognition;

function recognitionConstructor(): RecognitionConstructor | null {
  const w = window as unknown as {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const noSubscribe = () => () => undefined;

/**
 * Dictation for a text field: the browser transcribes speech in Spanish
 * (es-MX) while the user talks. `onInterim` shows the words still being
 * recognized; `onFinal` hands over each settled phrase. Hidden where the
 * browser cannot transcribe (e.g. Firefox).
 */
export function VoiceInput({
  onInterim,
  onFinal,
  onListeningChange,
  disabled,
}: {
  onInterim: (text: string) => void;
  onFinal: (text: string) => void;
  /** While listening the form locks the field and the submit button. */
  onListeningChange: (listening: boolean) => void;
  disabled?: boolean;
}) {
  const supported = useSyncExternalStore(
    noSubscribe,
    () => recognitionConstructor() !== null,
    () => false,
  );
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string>();
  const recognition = useRef<Recognition | null>(null);
  const handlers = useRef({ onInterim, onFinal, onListeningChange });
  useEffect(() => {
    handlers.current = { onInterim, onFinal, onListeningChange };
  });

  useEffect(() => () => recognition.current?.abort(), []);

  if (!supported) return null;

  function start() {
    const Ctor = recognitionConstructor();
    if (!Ctor) return;
    const r = new Ctor();
    r.lang = 'es-MX';
    r.continuous = true;
    r.interimResults = true;
    r.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (!result) continue;
        if (result.isFinal) handlers.current.onFinal(result[0].transcript);
        else interim += result[0].transcript;
      }
      handlers.current.onInterim(interim);
    };
    r.onerror = (event) => {
      setError(
        event.error === 'not-allowed' || event.error === 'service-not-allowed'
          ? c.denied
          : c.failed,
      );
    };
    r.onend = () => {
      handlers.current.onInterim('');
      handlers.current.onListeningChange(false);
      setListening(false);
      recognition.current = null;
    };
    setError(undefined);
    recognition.current = r;
    r.start();
    handlers.current.onListeningChange(true);
    setListening(true);
  }

  function stop() {
    recognition.current?.stop();
  }

  return (
    <div className="space-y-1.5">
      <Button
        type="button"
        variant={listening ? 'primary' : 'secondary'}
        size="sm"
        onClick={listening ? stop : start}
        disabled={disabled && !listening}
        aria-pressed={listening}
      >
        {listening ? <Square aria-hidden /> : <Mic aria-hidden />}
        {listening ? c.stop : c.start}
      </Button>
      <p aria-live="polite" className="text-footnote text-text-dim empty:hidden">
        {listening ? c.listening : error}
      </p>
    </div>
  );
}
