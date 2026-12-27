'use client';

import { PRIORITIES, type Priority } from '@transport/pipeline';
import { useRouter } from 'next/navigation';
import { useId, useState, useTransition } from 'react';

import { Button } from '@/components/ui/button';
import { Field, fieldHelpId } from '@/components/ui/field';
import { Notice } from '@/components/ui/notice';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { pipelineCopy } from '@/lib/pipeline/copy';
import { appendTranscript } from '@/lib/pipeline/speech';
import { cn } from '@/lib/utils';

import { VoiceInput } from './voice-input';

const c = pipelineCopy.newRequest;
const MAX_DESCRIPTION = 5000;

/**
 * A new change request. `fromPage` (the floating button) prefixes the
 * description with the screen it was sent from.
 */
export function RequestForm({ fromPage, className }: { fromPage?: string; className?: string }) {
  const descId = useId();
  const prioId = useId();
  const [description, setDescription] = useState('');
  // Words still being recognized while the user dictates, shown after the text.
  const [interim, setInterim] = useState('');
  // While dictating, the field and the submit button wait for the last phrase:
  // the browser settles it only when dictation stops.
  const [dictating, setDictating] = useState(false);
  const [priority, setPriority] = useState<Priority>('medium');
  const [descError, setDescError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [formSuccess, setFormSuccess] = useState(false);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();
  // The pipeline's limit applies to the final text, the page prefix included.
  const prefix = fromPage ? `${c.fromPage(fromPage)}\n\n` : '';
  const maxLength = MAX_DESCRIPTION - prefix.length;

  function validate(): boolean {
    const trimmed = description.trim();
    if (trimmed.length < 10 || trimmed.length > maxLength) {
      setDescError(c.descriptionHint);
      return false;
    }
    setDescError(undefined);
    return true;
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(undefined);
    setFormSuccess(false);
    if (dictating || !validate()) return;

    startTransition(async () => {
      try {
        const text = description.trim();
        const res = await fetch('/solicitudes/api', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            description: prefix + text,
            priority,
          }),
        });
        if (!res.ok) {
          const body = await res.json().catch(() => null);
          setFormError(body?.error ?? c.error);
          return;
        }
        setDescription('');
        setPriority('medium');
        setFormSuccess(true);
        // Realtime also refreshes the list, but it may be unavailable.
        router.refresh();
      } catch {
        setFormError(c.error);
      }
    });
  }

  return (
    <form onSubmit={handleSubmit} className={cn('space-y-5', className)}>
      <Field label={c.descriptionLabel} htmlFor={descId} error={descError} hint={c.descriptionHint}>
        <Textarea
          id={descId}
          value={interim ? appendTranscript(description, interim, maxLength) : description}
          onChange={(e) => setDescription(e.target.value)}
          readOnly={dictating}
          placeholder={c.descriptionPlaceholder}
          minLength={10}
          maxLength={maxLength}
          rows={4}
          required
          aria-describedby={fieldHelpId(descId)}
          aria-invalid={descError ? true : undefined}
        />
      </Field>

      <VoiceInput
        disabled={isPending}
        onInterim={setInterim}
        onListeningChange={setDictating}
        onFinal={(text) => setDescription((current) => appendTranscript(current, text, maxLength))}
      />

      <Field label={c.priorityLabel} htmlFor={prioId}>
        <Select
          id={prioId}
          value={priority}
          onChange={(e) => setPriority(e.target.value as Priority)}
        >
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {pipelineCopy.priority[p]}
            </option>
          ))}
        </Select>
      </Field>

      {formError && <Notice tone="error">{formError}</Notice>}
      {formSuccess && <Notice tone="success">{c.success}</Notice>}

      <Button type="submit" loading={isPending} disabled={dictating} size="lg">
        {c.submit}
      </Button>
    </form>
  );
}
