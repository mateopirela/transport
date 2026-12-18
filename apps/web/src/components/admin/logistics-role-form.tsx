'use client';

import { waveWWebCopy } from '@transport/shared';
import { useActionState, useState } from 'react';

import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { setLogisticsRoleAction } from '@/lib/admin/users-actions';
import type { FormState } from '@/lib/forms';

const c = waveWWebCopy.logisticsRole;

/**
 * Admin → Usuarios: designates or removes the primary Logística profile (W3, D39-E1),
 * asking first. Designating creates the `logistics_staff` row with `is_primary`; the
 * rest of the team is invited by that primary profile, never through public sign-up.
 */
export function LogisticsRoleForm({
  userId,
  name,
  isLogistics,
}: {
  userId: string;
  name: string | null;
  isLogistics: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(
    async (previous: FormState, data: FormData): Promise<FormState> => {
      const next = await setLogisticsRoleAction(previous, data);
      // The row comes back with its new role.
      if (!next.error) setOpen(false);
      return next;
    },
    {},
  );
  const who = name ?? c.unnamed;
  const label = isLogistics ? c.take : c.give;
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button type="button" size="sm" variant={isLogistics ? 'destructive' : 'secondary'}>
          {label}
        </Button>
      }
      title={isLogistics ? c.takeTitle(who) : c.giveTitle(who)}
      description={isLogistics ? c.takeBody : c.giveBody}
      confirmLabel={label}
      destructive={isLogistics}
      action={action}
      pending={pending}
      error={state.error}
    >
      <input type="hidden" name="userId" value={userId} />
      <input type="hidden" name="on" value={isLogistics ? 'false' : 'true'} />
      {/* Platform admins only ever designate the primary profile. */}
      <input type="hidden" name="isPrimary" value="true" />
    </ConfirmDialog>
  );
}
