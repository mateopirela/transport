'use client';

import { useRouter } from 'next/navigation';
import { useId, useState, useTransition } from 'react';
import type { FormEvent } from 'react';

import { logisticsDirectoryCopy, type ReviewDecision } from '@transport/shared';

import { reviewDocument } from '@/lib/logistics/review-actions';

type ReviewActionsFormProps = {
  documentId: string;
  documentLabel?: string;
  disabled?: boolean;
};

const REASON_MAX_LENGTH = 500;

function decisionRequiresReason(decision: ReviewDecision): boolean {
  return decision === 'reject' || decision === 'request_correction';
}

export function ReviewActionsForm({
  documentId,
  documentLabel,
  disabled = false,
}: ReviewActionsFormProps) {
  const router = useRouter();
  const copy = logisticsDirectoryCopy.review;
  const reasonId = useId();
  const titleId = useId();

  const [pendingDecision, setPendingDecision] = useState<ReviewDecision | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const decisionLabels: Record<ReviewDecision, string> = {
    approve: copy.approve,
    reject: copy.reject,
    request_correction: copy.requestCorrection,
  };

  function openDialog(decision: ReviewDecision) {
    setPendingDecision(decision);
    setReason('');
    setError(null);
    setSuccess(null);
  }

  function closeDialog() {
    if (isPending) return;
    setPendingDecision(null);
    setReason('');
    setError(null);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pendingDecision) return;

    const trimmedReason = reason.trim();
    if (decisionRequiresReason(pendingDecision) && trimmedReason.length === 0) {
      setError(copy.reasonRequired);
      return;
    }

    const decision = pendingDecision;
    setError(null);

    startTransition(async () => {
      const result = await reviewDocument({
        documentId,
        decision,
        reason: trimmedReason.length > 0 ? trimmedReason : undefined,
      });

      if (result.ok) {
        setPendingDecision(null);
        setReason('');
        setSuccess(copy.success);
        router.refresh();
      } else {
        setError(result.error || copy.genericError);
      }
    });
  }

  const reasonRequired = pendingDecision ? decisionRequiresReason(pendingDecision) : false;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => openDialog('approve')}
          disabled={disabled || isPending}
          className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {copy.approve}
        </button>
        <button
          type="button"
          onClick={() => openDialog('request_correction')}
          disabled={disabled || isPending}
          className="rounded-md border border-amber-500 px-3 py-1.5 text-sm font-medium text-amber-700 hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {copy.requestCorrection}
        </button>
        <button
          type="button"
          onClick={() => openDialog('reject')}
          disabled={disabled || isPending}
          className="rounded-md border border-red-500 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {copy.reject}
        </button>
      </div>

      {success ? (
        <p role="status" className="text-sm text-green-700">
          {success}
        </p>
      ) : null}

      {pendingDecision ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl"
          >
            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
              <div>
                <h2 id={titleId} className="text-lg font-semibold">
                  {decisionLabels[pendingDecision]}
                </h2>
                {documentLabel ? <p className="text-sm text-gray-600">{documentLabel}</p> : null}
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor={reasonId} className="text-sm font-medium">
                  {copy.reasonLabel}
                  {reasonRequired ? ' *' : ''}
                </label>
                <textarea
                  id={reasonId}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  maxLength={REASON_MAX_LENGTH}
                  rows={4}
                  required={reasonRequired}
                  placeholder={copy.reasonPlaceholder}
                  disabled={isPending}
                  className="rounded-md border border-gray-300 px-3 py-2 text-sm"
                />
              </div>

              {error ? (
                <p role="alert" className="text-sm text-red-700">
                  {error}
                </p>
              ) : null}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={closeDialog}
                  disabled={isPending}
                  className="rounded-md border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-50"
                >
                  {copy.cancel}
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="rounded-md bg-gray-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-50"
                >
                  {isPending ? copy.submitting : copy.confirm}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}