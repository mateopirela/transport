'use client';

import { brokeredCopy, formatMoney } from '@transport/shared';
import { useActionState } from 'react';

import { Notice } from '@/components/auth-forms';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field, fieldHelpId } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import {
  approveBrokeredQuote,
  rejectBrokeredQuote,
  requestUrgentQuote,
  sendDraftToPlatform,
} from '@/lib/loads/actions';

const c = brokeredCopy.shipper;

/**
 * Accepts the price Transport quoted (I6): the primary of a quoted brokered
 * load. It sends the price on screen, so a price changed meanwhile is refused.
 */
export function ApproveQuoteButton({
  loadId,
  priceCents,
  revision,
}: {
  loadId: string;
  priceCents: number;
  /** The version of the load the price is for (N10). */
  revision: number;
}) {
  const [state, action, pending] = useActionState(approveBrokeredQuote, {});
  return (
    <form action={action} className="space-y-2">
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <input type="hidden" name="loadId" value={loadId} />
      <input type="hidden" name="priceCents" value={priceCents} />
      <input type="hidden" name="revision" value={revision} />
      <Button type="submit" className="w-full" disabled={pending} loading={pending}>
        {pending ? c.approving : c.approve(formatMoney(priceCents))}
      </Button>
    </form>
  );
}

/**
 * Rejects the price Transport quoted (L4): the secondary next to accepting it.
 * It asks first and takes an optional reason; the price on screen goes with
 * it, so a price changed meanwhile is refused.
 */
export function RejectQuoteButton({
  loadId,
  priceCents,
  revision,
}: {
  loadId: string;
  priceCents: number;
  /** The version of the load the price is for (N10). */
  revision: number;
}) {
  const [state, action, pending] = useActionState(rejectBrokeredQuote, {});
  const reasonError = state.fieldErrors?.reason;
  return (
    <ConfirmDialog
      trigger={
        <Button variant="secondary" className="w-full" data-testid="reject-quote">
          {c.reject}
        </Button>
      }
      title={c.rejectTitle}
      description={c.rejectDescription}
      confirmLabel={pending ? c.rejecting : c.rejectConfirm}
      action={action}
      pending={pending}
      error={state.error}
    >
      <input type="hidden" name="loadId" value={loadId} />
      <input type="hidden" name="priceCents" value={priceCents} />
      <input type="hidden" name="revision" value={revision} />
      <Field
        label={c.rejectReason}
        htmlFor="reject-quote-reason"
        hint={c.rejectReasonHint}
        error={reasonError}
      >
        <Textarea
          id="reject-quote-reason"
          name="reason"
          rows={2}
          maxLength={1000}
          aria-invalid={reasonError ? true : undefined}
          aria-describedby={reasonError ? fieldHelpId('reject-quote-reason') : undefined}
        />
      </Field>
    </ConfirmDialog>
  );
}

/** Asks Logística to quote a load it already has before the others (Q5). */
export function UrgentQuoteButton({ loadId }: { loadId: string }) {
  const [state, action, pending] = useActionState(requestUrgentQuote, {});
  const hintId = `urgent-quote-hint-${loadId}`;
  return (
    <form action={action} className="space-y-2">
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <input type="hidden" name="loadId" value={loadId} />
      <Button
        type="submit"
        variant="secondary"
        disabled={pending}
        loading={pending}
        aria-describedby={hintId}
        data-testid="request-urgent-quote"
      >
        {pending ? c.urgent.pending : c.urgent.button}
      </Button>
      <p id={hintId} className="text-footnote text-text-dim">
        {c.urgent.buttonHint}
      </p>
    </form>
  );
}

/**
 * Sends a draft to Logística (N-D4): the primary of a draft's screen. Its
 * price goes as the client's target; without one, it asks for a quote.
 */
export function SendDraftButton({
  loadId,
  targetPriceCents,
}: {
  loadId: string;
  targetPriceCents: number | null;
}) {
  const [state, action, pending] = useActionState(sendDraftToPlatform, {});
  return (
    <form action={action} className="space-y-2">
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <input type="hidden" name="loadId" value={loadId} />
      <input type="hidden" name="targetPriceCents" value={targetPriceCents ?? ''} />
      <Button type="submit" className="w-full" disabled={pending} loading={pending}>
        {pending ? c.submitting : c.submit}
      </Button>
    </form>
  );
}
