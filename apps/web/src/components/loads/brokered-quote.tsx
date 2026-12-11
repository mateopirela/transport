'use client';

import { brokeredCopy, formatMoney } from '@transport/shared';
import { useActionState } from 'react';

import { Notice } from '@/components/auth-forms';
import { Button } from '@/components/ui/button';
import { approveBrokeredQuote, sendDraftToPlatform } from '@/lib/loads/actions';

const c = brokeredCopy.shipper;

/**
 * Accepts the price Transport quoted (I6): the primary of a quoted brokered
 * load. It sends the price on screen, so a price changed meanwhile is refused.
 */
export function ApproveQuoteButton({ loadId, priceCents }: { loadId: string; priceCents: number }) {
  const [state, action, pending] = useActionState(approveBrokeredQuote, {});
  return (
    <form action={action} className="space-y-2">
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <input type="hidden" name="loadId" value={loadId} />
      <input type="hidden" name="priceCents" value={priceCents} />
      <Button type="submit" className="w-full" disabled={pending} loading={pending}>
        {pending ? c.approving : c.approve(formatMoney(priceCents))}
      </Button>
    </form>
  );
}

/**
 * Sends a draft to Transport (W2, D39-E1): the primary of a draft's screen.
 * Its price goes as the client's target. Secondary while the client may also
 * publish it directly.
 */
export function SendDraftButton({
  loadId,
  targetPriceCents,
  variant = 'primary',
}: {
  loadId: string;
  targetPriceCents: number;
  variant?: 'primary' | 'secondary';
}) {
  const [state, action, pending] = useActionState(sendDraftToPlatform, {});
  return (
    <form action={action} className="space-y-2">
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <input type="hidden" name="loadId" value={loadId} />
      <input type="hidden" name="targetPriceCents" value={targetPriceCents} />
      <Button
        type="submit"
        variant={variant}
        className="w-full"
        disabled={pending}
        loading={pending}
      >
        {pending ? c.submitting : c.submit}
      </Button>
    </form>
  );
}
