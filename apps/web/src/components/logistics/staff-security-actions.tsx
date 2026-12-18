'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { logisticsCopy } from '@transport/shared';
import {
  clearStaffPermissionsAction,
  deactivateStaffAction,
  reactivateStaffAction,
  revokeStaffSessionsAction,
} from '@/lib/logistics/team-actions';

type SecurityActionKind = 'deactivate' | 'reactivate' | 'revokeSessions' | 'clearPermissions';

type ActionResult = { ok: boolean; error?: string };

type StaffSecurityActionsProps = {
  userId: string;
  userName: string;
  isActive: boolean;
};

const copy = logisticsCopy.team.security;

const ACTIONS: Record<SecurityActionKind, (userId: string) => Promise<ActionResult>> = {
  deactivate: deactivateStaffAction,
  reactivate: reactivateStaffAction,
  revokeSessions: revokeStaffSessionsAction,
  clearPermissions: clearStaffPermissionsAction,
};

export function StaffSecurityActions({ userId, userName, isActive }: StaffSecurityActionsProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [pendingKind, setPendingKind] = useState<SecurityActionKind | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (pendingKind && !dialog.open) {
      dialog.showModal();
    } else if (!pendingKind && dialog.open) {
      dialog.close();
    }
  }, [pendingKind]);

  function openConfirmation(kind: SecurityActionKind) {
    setMessage(null);
    setPendingKind(kind);
  }

  function closeConfirmation() {
    if (isPending) return;
    setPendingKind(null);
  }

  function confirm() {
    if (!pendingKind) return;
    const kind = pendingKind;
    startTransition(async () => {
      try {
        const result = await ACTIONS[kind](userId);
        if (result.ok) {
          setMessage({ type: 'success', text: copy.success[kind] });
        } else {
          setMessage({ type: 'error', text: result.error ?? copy.genericError });
        }
      } catch {
        setMessage({ type: 'error', text: copy.genericError });
      } finally {
        setPendingKind(null);
      }
    });
  }

  const buttonClass =
    'rounded-md border border-gray-300 px-3 py-1.5 text-sm font-medium hover:bg-gray-50 disabled:opacity-50';
  const dangerClass =
    'rounded-md border border-red-300 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50';

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {isActive ? (
          <>
            <button
              type="button"
              className={buttonClass}
              disabled={isPending}
              onClick={() => openConfirmation('clearPermissions')}
            >
              {copy.buttons.clearPermissions}
            </button>
            <button
              type="button"
              className={buttonClass}
              disabled={isPending}
              onClick={() => openConfirmation('revokeSessions')}
            >
              {copy.buttons.revokeSessions}
            </button>
            <button
              type="button"
              className={dangerClass}
              disabled={isPending}
              onClick={() => openConfirmation('deactivate')}
            >
              {copy.buttons.deactivate}
            </button>
          </>
        ) : (
          <button
            type="button"
            className={buttonClass}
            disabled={isPending}
            onClick={() => openConfirmation('reactivate')}
          >
            {copy.buttons.reactivate}
          </button>
        )}
      </div>

      {message ? (
        <p
          role={message.type === 'error' ? 'alert' : 'status'}
          className={message.type === 'error' ? 'text-sm text-red-700' : 'text-sm text-green-700'}
        >
          {message.text}
        </p>
      ) : null}

      <dialog
        ref={dialogRef}
        aria-labelledby={`staff-security-title-${userId}`}
        aria-describedby={`staff-security-desc-${userId}`}
        onClose={() => {
          if (!isPending) setPendingKind(null);
        }}
        className="max-w-md rounded-lg p-6 shadow-xl backdrop:bg-black/40"
      >
        {pendingKind ? (
          <div className="flex flex-col gap-4">
            <h2 id={`staff-security-title-${userId}`} className="text-lg font-semibold">
              {copy.confirm[pendingKind].title(userName)}
            </h2>
            <p id={`staff-security-desc-${userId}`} className="text-sm text-gray-700">
              {copy.confirm[pendingKind].description}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className={buttonClass}
                disabled={isPending}
                onClick={closeConfirmation}
              >
                {copy.cancel}
              </button>
              <button
                type="button"
                className={dangerClass}
                disabled={isPending}
                onClick={confirm}
              >
                {isPending ? copy.processing : copy.confirm[pendingKind].action}
              </button>
            </div>
          </div>
        ) : null}
      </dialog>
    </div>
  );
}