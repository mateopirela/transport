'use client';

import { PRIORITIES, type Priority } from '@transport/pipeline';
import { useId, useState, useTransition } from 'react';

import { Button } from '@/components/ui/button';
import { Field, fieldHelpId } from '@/components/ui/field';
import { Notice } from '@/components/ui/notice';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { pipelineCopy } from '@/lib/pipeline/copy';
import { cn } from '@/lib/utils';

const c = pipelineCopy.newRequest;

/**
 * A new change request. `fromPage` (the floating button) prefixes the
 * description with the screen it was sent from.
 */
export function RequestForm({ fromPage, className }: { fromPage?: string; className?: string }) {
  const descId = useId();
  const prioId = useId();
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<Priority>('medium');
  const [descError, setDescError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [formSuccess, setFormSuccess] = useState(false);
  const [isPending, startTransition] = useTransition();

  function validate(): boolean {
    const trimmed = description.trim();
    if (trimmed.length < 10 || trimmed.length > 5000) {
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
    if (!validate()) return;

    startTransition(async () => {
      try {
        const text = description.trim();
        const res = await fetch('/solicitudes/api', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            description: fromPage ? `${c.fromPage(fromPage)}\n\n${text}` : text,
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
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={c.descriptionPlaceholder}
          minLength={10}
          maxLength={5000}
          rows={4}
          required
          aria-describedby={fieldHelpId(descId)}
          aria-invalid={descError ? true : undefined}
        />
      </Field>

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

      <Button type="submit" loading={isPending} size="lg">
        {c.submit}
      </Button>
    </form>
  );
}
