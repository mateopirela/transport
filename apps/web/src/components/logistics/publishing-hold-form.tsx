'use client';

import { MAX_HOLD_REASON, ratingsCopy, type HoldPolicy } from '@transport/shared';
import { useActionState, useId } from 'react';

import { Button } from '@/components/ui/button';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { Field, fieldHelpId } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { Textarea } from '@/components/ui/textarea';
import {
  holdCarrierAction,
  releaseCarrierAction,
  setHoldPolicyAction,
} from '@/lib/logistics/publishing-hold-actions';

const c = ratingsCopy.hold;

/**
 * Stops publishing loads to a carrier, with a reason, or resumes it (N7). Its
 * ratings can also stop it (Z1), but only Logística resumes it.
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

/** When a badly rated carrier stops by itself (Equipo; the principal only, Z1). */
export function HoldPolicyForm({ policy }: { policy: HoldPolicy }) {
  const id = useId();
  const [state, action, pending] = useActionState(setHoldPolicyAction, {});
  const averageError = state.fieldErrors?.minAverage;
  const ratingsError = state.fieldErrors?.minRatings;
  return (
    <form
      action={action}
      className="max-w-xl space-y-4 p-5"
      noValidate
      data-testid="hold-policy-form"
    >
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.message && <Notice tone="success">{state.message}</Notice>}
      <p className="text-subhead text-text-dim">{c.policy.description}</p>
      <Field
        label={c.policy.average}
        htmlFor={`${id}-average`}
        error={averageError}
        hint={c.policy.averageHint}
      >
        <Input
          id={`${id}-average`}
          name="minAverage"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={state.values?.minAverage ?? ratingsCopy.average(policy.minAverage)}
          aria-invalid={averageError ? true : undefined}
          aria-describedby={fieldHelpId(`${id}-average`)}
        />
      </Field>
      <Field
        label={c.policy.ratings}
        htmlFor={`${id}-ratings`}
        error={ratingsError}
        hint={c.policy.ratingsHint}
      >
        <Input
          id={`${id}-ratings`}
          name="minRatings"
          inputMode="numeric"
          autoComplete="off"
          defaultValue={state.values?.minRatings ?? String(policy.minRatings)}
          aria-invalid={ratingsError ? true : undefined}
          aria-describedby={fieldHelpId(`${id}-ratings`)}
        />
      </Field>
      <p className="text-footnote text-text-dim">{c.policy.note}</p>
      <Button type="submit" variant="secondary" loading={pending}>
        {pending ? c.policy.pending : c.policy.submit}
      </Button>
    </form>
  );
}
