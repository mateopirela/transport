'use client';

import { centsToPesosInput, logisticsMarginCopy } from '@transport/shared';
import { useActionState, useId } from 'react';

import { Button } from '@/components/ui/button';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { Field, fieldHelpId } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { Textarea } from '@/components/ui/textarea';
import type { FormState } from '@/lib/forms';
import { decideMarginApprovalAction, setMinMarginAction } from '@/lib/logistics/margin-actions';

const c = logisticsMarginCopy;

/**
 * The principal's answer to a request of approval (L5): approve (the offer is
 * contracted) or not (it stays pending), with an optional note the employee
 * reads. Neither is the primary of the screen: both are secondary buttons.
 */
export function MarginDecisionForm({ approvalId, loadId }: { approvalId: string; loadId: string }) {
  const id = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(
    decideMarginApprovalAction,
    {},
  );
  return (
    <form action={action} className="space-y-3 text-left" noValidate>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.message && <Notice tone="success">{state.message}</Notice>}
      <input type="hidden" name="approvalId" value={approvalId} />
      <input type="hidden" name="loadId" value={loadId} />
      <Field label={c.decide.note} htmlFor={`${id}-note`}>
        <Textarea
          id={`${id}-note`}
          name="note"
          rows={2}
          maxLength={1000}
          aria-describedby={fieldHelpId(`${id}-note`)}
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <ConfirmSubmit
          name="decision"
          value="approve"
          size="sm"
          loading={pending}
          title={c.decide.approveTitle}
          description={c.decide.approveBody}
          confirmLabel={c.decide.approveConfirm}
        >
          {c.decide.approve}
        </ConfirmSubmit>
        <ConfirmSubmit
          name="decision"
          value="reject"
          size="sm"
          variant="destructive"
          destructive
          disabled={pending}
          title={c.decide.rejectTitle}
          description={c.decide.rejectBody}
          confirmLabel={c.decide.rejectConfirm}
        >
          {c.decide.reject}
        </ConfirmSubmit>
      </div>
    </form>
  );
}

/** The global minimum margin, in pesos (Equipo; the principal only). */
export function MinMarginForm({ minMarginCents }: { minMarginCents: number }) {
  const id = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(setMinMarginAction, {});
  const error = state.fieldErrors?.minMargin;
  return (
    <form action={action} className="max-w-xl space-y-4 p-5" noValidate>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.message && <Notice tone="success">{state.message}</Notice>}
      <p className="text-subhead text-text-dim">{c.policy.description}</p>
      <Field label={c.policy.label} htmlFor={`${id}-min`} error={error} hint={c.policy.hint}>
        <Input
          id={`${id}-min`}
          name="minMargin"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={state.values?.minMargin ?? centsToPesosInput(minMarginCents)}
          aria-invalid={error ? true : undefined}
          aria-describedby={fieldHelpId(`${id}-min`)}
        />
      </Field>
      <Button type="submit" variant="secondary" loading={pending}>
        {pending ? c.policy.pending : c.policy.submit}
      </Button>
    </form>
  );
}
