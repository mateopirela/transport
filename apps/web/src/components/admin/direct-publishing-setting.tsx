'use client';

import { directPublishingCopy } from '@transport/shared';
import { useActionState, useState } from 'react';

import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Notice } from '@/components/ui/notice';
import { Pill } from '@/components/ui/pill';
import { directPublishingDialog } from '@/lib/admin/direct-publishing';
import { setDirectPublishingAction } from '@/lib/admin/settings-actions';
import type { FormState } from '@/lib/forms';

const c = directPublishingCopy;

/**
 * The switch of loads.direct_publishing (X3, D39-E1). It asks first, both
 * ways: on, the clients publish directly and Logística no longer prices every
 * load; off, every new load goes back through Logística.
 */
export function DirectPublishingSetting({ on }: { on: boolean }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(
    async (previous: FormState, data: FormData): Promise<FormState> => {
      const next = await setDirectPublishingAction(previous, data);
      if (next.message) setOpen(false);
      return next;
    },
    {},
  );
  const dialog = directPublishingDialog(on);
  return (
    <div className="space-y-4" data-testid="direct-publishing-setting">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-subhead text-text">
          {c.current}: <Pill tone={on ? 'done' : 'inactive'}>{on ? c.on : c.off}</Pill>
        </p>
        <ConfirmDialog
          open={open}
          onOpenChange={setOpen}
          trigger={
            <Button type="button" variant="secondary">
              {dialog.trigger}
            </Button>
          }
          title={dialog.title}
          description={dialog.body}
          confirmLabel={dialog.trigger}
          action={action}
          pending={pending}
          error={state.error}
        >
          <input type="hidden" name="on" value={on ? 'false' : 'true'} />
        </ConfirmDialog>
      </div>
      {state.message && <Notice tone="success">{state.message}</Notice>}
    </div>
  );
}
