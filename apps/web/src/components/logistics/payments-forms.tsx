'use client';

import { logisticsPaymentsCopy } from '@transport/shared';
import { useActionState, useId } from 'react';

import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { Disclosure } from '@/components/ui/disclosure';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import type { FormState } from '@/lib/forms';
import { approvePaymentAction, rejectPaymentAction } from '@/lib/logistics/payments-actions';

const c = logisticsPaymentsCopy;

function StateNotice({ state }: { state: FormState }) {
  if (state.error) return <Notice tone="error">{state.error}</Notice>;
  if (state.message) return <Notice tone="success">{state.message}</Notice>;
  return null;
}

/**
 * The principal approves a request, after a dialog that says what Fulmis pays
 * before the client does. When Postgres says the approval goes over the
 * exposure limit, the form asks to tick that it goes over and sends it again.
 */
export function ApprovePaymentForm({
  tripId,
  amount,
  carrier,
}: {
  tripId: string;
  /** What Fulmis pays the carrier now, as money. */
  amount: string;
  carrier: string;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(approvePaymentAction, {});
  const askConfirmation = state.values?.overLimit === '1';
  return (
    <form action={action} className="space-y-2" noValidate>
      <input type="hidden" name="tripId" value={tripId} />
      {askConfirmation && (
        <label className="flex items-center gap-2.5 text-subhead text-text">
          <input type="checkbox" name="confirmOverLimit" className="size-4 accent-accent" />
          {c.approve.confirmOverLimit}
        </label>
      )}
      <StateNotice state={state} />
      <ConfirmSubmit
        size="sm"
        variant="primary"
        loading={pending}
        title={c.approve.title}
        description={c.approve.body(amount, carrier)}
        confirmLabel={c.approve.confirm}
      >
        {c.approve.label}
      </ConfirmSubmit>
    </form>
  );
}

/** The principal rejects a request with the reason the carrier sees. */
export function RejectPaymentForm({ tripId }: { tripId: string }) {
  const id = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(rejectPaymentAction, {});
  return (
    <Disclosure summary={c.reject.label} look="inline" tone="red" open={Boolean(state.error)}>
      <form action={action} className="mt-2 space-y-3" noValidate>
        <input type="hidden" name="tripId" value={tripId} />
        <div className="space-y-2">
          <Label htmlFor={`${id}-reason`} className="block">
            {c.reject.reason}
          </Label>
          <Input
            id={`${id}-reason`}
            name="reason"
            maxLength={500}
            autoComplete="off"
            aria-describedby={`${id}-help`}
          />
          <p id={`${id}-help`} className="text-footnote text-text-dim">
            {c.reject.reasonHelp}
          </p>
        </div>
        <StateNotice state={state} />
        <ConfirmSubmit
          size="sm"
          variant="destructive"
          destructive
          loading={pending}
          title={c.reject.title}
          description={c.reject.body}
          confirmLabel={c.reject.confirm}
          // Without a reason the server asks for it: nothing to confirm yet.
          skip={(data) => String(data.get('reason') ?? '').trim() === ''}
        >
          {c.reject.submit}
        </ConfirmSubmit>
      </form>
    </Disclosure>
  );
}
