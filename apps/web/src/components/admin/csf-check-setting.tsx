'use client';

import { CSF_CHECK_MODES, csfCheckCopy, csfCheckMode, type CsfCheckMode } from '@transport/shared';
import { useActionState, useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field, fieldHelpId } from '@/components/ui/field';
import { Notice } from '@/components/ui/notice';
import { Pill } from '@/components/ui/pill';
import { Select } from '@/components/ui/select';
import { setCsfCheckAction } from '@/lib/admin/settings-actions';
import type { FormState } from '@/lib/forms';

const c = csfCheckCopy.setting;

/**
 * The switch of verification.csf_check (M3, M-D3): off, only the signal of the
 * queue, or approving too. It asks first: turned on, the companies start to
 * read the notice that JP reviews.
 */
export function CsfCheckSetting({ mode }: { mode: CsfCheckMode }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [next, setNext] = useState<CsfCheckMode>(mode);
  const [state, action, pending] = useActionState(
    async (previous: FormState, data: FormData): Promise<FormState> => {
      const result = await setCsfCheckAction(previous, data);
      if (result.message) setOpen(false);
      return result;
    },
    {},
  );
  return (
    <div className="space-y-4" data-testid="csf-check-setting">
      <p className="flex items-center gap-2 text-subhead text-text">
        {c.current}: <Pill tone={mode === 'off' ? 'inactive' : 'done'}>{c.modes[mode]}</Pill>
      </p>
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-start">
        <Field label={c.label} htmlFor={id} hint={c.explain[next]}>
          <Select
            id={id}
            value={next}
            onChange={(event) => setNext(csfCheckMode(event.target.value))}
            aria-describedby={fieldHelpId(id)}
          >
            {CSF_CHECK_MODES.map((option) => (
              <option key={option} value={option}>
                {c.modes[option]}
              </option>
            ))}
          </Select>
        </Field>
        <ConfirmDialog
          open={open}
          onOpenChange={setOpen}
          trigger={
            <Button
              type="button"
              variant="secondary"
              className="sm:mt-7"
              disabled={next === mode || pending}
            >
              {c.save}
            </Button>
          }
          title={c.confirmTitle(c.modes[next])}
          description={next === 'off' ? c.confirmOff : c.confirmOn}
          confirmLabel={c.save}
          action={action}
          pending={pending}
          error={state.error}
        >
          <input type="hidden" name="mode" value={next} />
        </ConfirmDialog>
      </div>
      {next !== 'off' && (
        <p className="text-footnote text-text-dim">{csfCheckCopy.companyNotice}</p>
      )}
      {state.message && <Notice tone="success">{state.message}</Notice>}
    </div>
  );
}
