'use client';

import { logisticsTripsCopy } from '@transport/shared';
import { useActionState } from 'react';

import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import type { FormState } from '@/lib/forms';
import { confirmTripCoverageAction } from '@/lib/logistics/trip-actions';

const c = logisticsTripsCopy.coverage;

/**
 * Logística confirms that the policy on screen covers the trip (N2). It sends
 * which policy it was, so one uploaded meanwhile is refused.
 */
export function ConfirmCoverageForm({
  tripId,
  documentId,
}: {
  tripId: string;
  documentId: string;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(
    confirmTripCoverageAction,
    {},
  );
  return (
    <ConfirmDialog
      trigger={<Button data-testid="confirm-coverage">{c.confirm}</Button>}
      title={c.confirmTitle}
      description={c.confirmHelp}
      confirmLabel={pending ? c.confirming : c.confirm}
      action={action}
      pending={pending}
      error={state.error}
    >
      <input type="hidden" name="tripId" value={tripId} />
      <input type="hidden" name="documentId" value={documentId} />
    </ConfirmDialog>
  );
}
