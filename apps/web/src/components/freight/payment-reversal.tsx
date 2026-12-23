'use client';

import { formatDate, freightCopy, type FreightPaymentDirection } from '@transport/shared';
import { useActionState, useId } from 'react';

import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { Disclosure } from '@/components/ui/disclosure';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { Pill } from '@/components/ui/pill';
import { formText } from '@/lib/admin/confirm-text';
import { reverseFreightPaymentAction } from '@/lib/freight/actions';
import type { PaymentReversal } from '@/lib/freight/queries';
import type { FormState } from '@/lib/forms';
import { submitWithoutReset } from '@/lib/submit-without-reset';

const c = freightCopy.reversal;

/**
 * Under a recorded collection or payment (O1): why it was taken out, or the
 * form to do it for who may. One component for both, so the answer of the form
 * stays on the page when the row changes.
 */
export function PaymentReversalPart({
  paymentId,
  direction,
  amount,
  reference,
  reversal,
  canReverse,
}: {
  paymentId: string;
  direction: FreightPaymentDirection;
  /** The amount as money, for the dialog. */
  amount: string;
  reference: string;
  reversal: PaymentReversal | null;
  canReverse: boolean;
}) {
  const id = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(
    reverseFreightPaymentAction,
    {},
  );
  if (reversal) {
    return (
      <div className="mt-1 space-y-2 font-normal" data-testid="payment-reversal">
        {state.message && <Notice tone="success">{state.message}</Notice>}
        <Pill tone="attention">{c.pill}</Pill>
        <p className="text-footnote text-text-dim">
          {c.line(formatDate(reversal.at), reversal.by, reversal.reason)}
        </p>
      </div>
    );
  }
  if (!canReverse) return null;
  return (
    <Disclosure
      summary={c.open}
      look="inline"
      tone="red"
      open={Boolean(state.error)}
      className="font-normal"
    >
      <form
        action={action}
        onSubmit={submitWithoutReset(action)}
        className="mt-2 max-w-md space-y-3 sm:w-72"
        noValidate
      >
        <input type="hidden" name="paymentId" value={paymentId} />
        <p className="text-footnote text-text-dim">{c.help}</p>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-reason`} className="block">
            {c.reason}
          </Label>
          <Input
            id={`${id}-reason`}
            name="reason"
            maxLength={500}
            autoComplete="off"
            aria-describedby={`${id}-help`}
          />
          <p id={`${id}-help`} className="text-footnote text-text-dim">
            {c.reasonHelp}
          </p>
        </div>
        {state.error && <Notice tone="error">{state.error}</Notice>}
        <ConfirmSubmit
          size="sm"
          variant="destructive"
          destructive
          loading={pending}
          title={c.confirmTitle[direction]}
          description={c.confirmBody[direction](amount, reference)}
          confirmLabel={c.confirm}
          // Without a reason the server asks for it: nothing to confirm yet.
          skip={(data) => formText(data, 'reason').length < 3}
        >
          {c.submit}
        </ConfirmSubmit>
      </form>
    </Disclosure>
  );
}
