'use client';

import { loadsCopy } from '@transport/shared';
import { useActionState } from 'react';

import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field, fieldHelpId } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import { cancelLoad } from '@/lib/loads/actions';

const c = loadsCopy.actions;

/**
 * Cancels a load (§1.5: what cannot be undone asks first): the button opens a
 * dialog that says what happens to the offers, with an optional reason.
 */
export function CancelLoadForm({ loadId }: { loadId: string }) {
  const [state, action, pending] = useActionState(cancelLoad, {});
  const reasonError = state.fieldErrors?.reason;
  return (
    <ConfirmDialog
      trigger={
        <Button variant="destructive" className="w-full">
          {c.cancel}
        </Button>
      }
      title={c.cancelTitle}
      description={c.cancelHelp}
      confirmLabel={pending ? c.cancelling : c.cancelConfirm}
      destructive
      action={action}
      pending={pending}
      error={state.error}
    >
      <input type="hidden" name="loadId" value={loadId} />
      <Field label={c.cancelReason} htmlFor="cancel-reason" error={reasonError}>
        <Textarea
          id="cancel-reason"
          name="reason"
          rows={2}
          maxLength={1000}
          aria-invalid={reasonError ? true : undefined}
          aria-describedby={reasonError ? fieldHelpId('cancel-reason') : undefined}
        />
      </Field>
    </ConfirmDialog>
  );
}
