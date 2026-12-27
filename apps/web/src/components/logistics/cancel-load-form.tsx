'use client';

import { logisticsLoadsCopy } from '@transport/shared';
import { useActionState } from 'react';

import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field, fieldHelpId } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import type { FormState } from '@/lib/forms';
import { cancelLogisticsLoadAction } from '@/lib/logistics/cancel-actions';

const c = logisticsLoadsCopy.cancel;

/**
 * Cancels a load with a reason (L4, L-D3). What cannot be undone asks first
 * (§1.5): the button opens a dialog that says what happens to the offers and
 * that the client reads the reason. The reason is mandatory.
 */
export function LogisticsCancelLoadForm({ loadId }: { loadId: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(
    cancelLogisticsLoadAction,
    {},
  );
  const reasonError = state.fieldErrors?.reason;
  return (
    <ConfirmDialog
      trigger={
        <Button variant="destructive" className="w-full" data-testid="logistics-cancel-load">
          {c.button}
        </Button>
      }
      title={c.title}
      description={c.description}
      confirmLabel={pending ? c.cancelling : c.confirm}
      destructive
      action={action}
      pending={pending}
      error={state.error}
    >
      <input type="hidden" name="loadId" value={loadId} />
      <Field
        label={c.reason}
        htmlFor="logistics-cancel-reason"
        error={reasonError}
        hint={c.reasonHint}
      >
        <Textarea
          id="logistics-cancel-reason"
          name="reason"
          rows={3}
          maxLength={1000}
          required
          aria-invalid={reasonError ? true : undefined}
          aria-describedby={fieldHelpId('logistics-cancel-reason')}
        />
      </Field>
    </ConfirmDialog>
  );
}
