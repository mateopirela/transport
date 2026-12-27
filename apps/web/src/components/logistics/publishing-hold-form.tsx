'use client';

import { MAX_HOLD_REASON, ratingsCopy } from '@transport/shared';
import { useActionState, useId } from 'react';

import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { Field, fieldHelpId } from '@/components/ui/field';
import { Notice } from '@/components/ui/notice';
import { Textarea } from '@/components/ui/textarea';
import { holdCarrierAction, releaseCarrierAction } from '@/lib/logistics/publishing-hold-actions';

const c = ratingsCopy.hold;

/**
 * Stops publishing loads to a carrier, with a reason, or resumes it (N7). By
 * hand, never by the stars: there is no agreed threshold.
 */
export function PublishingHoldForm({ companyId, held }: { companyId: string; held: boolean }) {
  const id = useId();
  const [stopState, stop, stopping] = useActionState(holdCarrierAction, {});
  const [resumeState, resume, resuming] = useActionState(releaseCarrierAction, {});
  const state = held ? resumeState : stopState;
  // What the other form just did: this one took its place.
  const done = held ? stopState.message : resumeState.message;
  const pending = stopping || resuming;
  const error = state.fieldErrors?.reason;
  return (
    <form
      key={held ? 'resume' : 'stop'}
      action={held ? resume : stop}
      className="space-y-4"
      noValidate
    >
      {done && <Notice tone="success">{done}</Notice>}
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <input type="hidden" name="companyId" value={companyId} />
      <Field
        label={held ? c.releaseReason : c.reason}
        htmlFor={id}
        error={error}
        hint={c.reasonHint}
      >
        <Textarea
          id={id}
          name="reason"
          rows={2}
          maxLength={MAX_HOLD_REASON}
          defaultValue={state.values?.reason}
          aria-invalid={error ? true : undefined}
          aria-describedby={fieldHelpId(id)}
        />
      </Field>
      {held ? (
        <ConfirmSubmit
          title={c.resumeTitle}
          description={c.resumeBody}
          confirmLabel={c.resumeConfirm}
          loading={pending}
        >
          {c.resume}
        </ConfirmSubmit>
      ) : (
        <ConfirmSubmit
          variant="destructive"
          destructive
          title={c.stopTitle}
          description={c.stopBody}
          confirmLabel={c.stopConfirm}
          // Without a reason there is nothing to confirm: the server answers with the error.
          skip={(data) => String(data.get('reason') ?? '').trim().length < 3}
          loading={pending}
        >
          {c.stop}
        </ConfirmSubmit>
      )}
    </form>
  );
}
