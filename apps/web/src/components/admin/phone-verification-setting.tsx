'use client';

import { phoneVerificationCopy, waveWWebCopy } from '@transport/shared';
import { useActionState, useState } from 'react';

import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Notice } from '@/components/ui/notice';
import { Pill } from '@/components/ui/pill';
import { setPhoneVerificationAction } from '@/lib/admin/settings-actions';
import type { FormState } from '@/lib/forms';

const c = phoneVerificationCopy.setting;
const w = waveWWebCopy.phoneSetting;

/**
 * The switch of auth.phone_verification (W3, D15-E4). It asks first: turned
 * on without an SMS provider, nobody but the platform's staff can get in.
 */
export function PhoneVerificationSetting({ on }: { on: boolean }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(
    async (previous: FormState, data: FormData): Promise<FormState> => {
      const next = await setPhoneVerificationAction(previous, data);
      if (next.message) setOpen(false);
      return next;
    },
    {},
  );
  return (
    <div className="space-y-4" data-testid="phone-verification-setting">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-subhead text-text">
          {w.current}: <Pill tone={on ? 'done' : 'inactive'}>{on ? c.on : c.off}</Pill>
        </p>
        <ConfirmDialog
          open={open}
          onOpenChange={setOpen}
          trigger={
            <Button type="button" variant="secondary">
              {on ? w.turnOff : w.turnOn}
            </Button>
          }
          title={on ? w.offTitle : w.onTitle}
          description={on ? w.offBody : c.warning}
          confirmLabel={on ? w.turnOff : w.turnOn}
          action={action}
          pending={pending}
          error={state.error}
        >
          <input type="hidden" name="on" value={on ? 'false' : 'true'} />
        </ConfirmDialog>
      </div>
      {!on && <p className="text-footnote text-text-dim">{c.warning}</p>}
      {state.message && <Notice tone="success">{state.message}</Notice>}
    </div>
  );
}
