"use client";

import { useActionState, useState } from "react";
import { clientTeamCopy } from "@transport/shared";
import {
  approveTransferAction,
  rejectTransferAction,
  verifyTransferAction,
} from "@/lib/admin/transfer-actions";

const copy = clientTeamCopy.controlTransfer;

type ActionState = { ok: boolean; error?: string; message?: string } | null;

function FormFeedback({ state }: { state: ActionState }) {
  if (!state) return null;
  if (state.ok) {
    return (
      <p role="status" className="text-sm text-green-700">
        {state.message ?? copy.actionDone}
      </p>
    );
  }
  return (
    <p role="alert" className="text-sm text-red-700">
      {state.error ?? copy.actionFailed}
    </p>
  );
}

const primaryButton =
  "rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50";
const dangerButton =
  "rounded-md bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-50";
const inputClass =
  "w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none";

export function VerifyTransferForm({ requestId }: { requestId: string }) {
  const [state, formAction, pending] = useActionState<ActionState, FormData>(
    verifyTransferAction,
    null,
  );

  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="requestId" value={requestId} />
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{copy.verifyChecklistTitle}</legend>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="identityChecked" required className="mt-1" />
          <span>{copy.verifyIdentity}</span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="powerChecked" required className="mt-1" />
          <span>{copy.verifyPowerOfAttorney}</span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="charterChecked" required className="mt-1" />
          <span>{copy.verifyCharter}</span>
        </label>
      </fieldset>
      <div className="space-y-1">
        <label htmlFor={`verify-notes-${requestId}`} className="text-sm font-medium">
          {copy.notesLabel}
        </label>
        <textarea
          id={`verify-notes-${requestId}`}
          name="notes"
          rows={3}
          maxLength={1000}
          className={inputClass}
        />
      </div>
      <button type="submit" disabled={pending} className={primaryButton}>
        {pending ? copy.working : copy.verifyAction}
      </button>
      <FormFeedback state={state} />
    </form>
  );
}

export function ApproveTransferForm({
  requestId,
  companyName,
}: {
  requestId: string;
  companyName: string;
}) {
  const [state, formAction, pending] = useActionState<ActionState, FormData>(
    approveTransferAction,
    null,
  );
  const [confirmation, setConfirmation] = useState("");
  const phrase = copy.approveConfirmPhrase;
  const confirmed = confirmation.trim() === phrase;

  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="requestId" value={requestId} />
      <p className="text-sm">
        {copy.approveWarning} <strong>{companyName}</strong>
      </p>
      <div className="space-y-1">
        <label htmlFor={`approve-confirm-${requestId}`} className="text-sm font-medium">
          {copy.approveConfirmLabel} <code>{phrase}</code>
        </label>
        <input
          id={`approve-confirm-${requestId}`}
          name="confirmation"
          type="text"
          autoComplete="off"
          value={confirmation}
          onChange={(event) => setConfirmation(event.target.value)}
          className={inputClass}
        />
      </div>
      <button type="submit" disabled={pending || !confirmed} className={primaryButton}>
        {pending ? copy.working : copy.approveAction}
      </button>
      <FormFeedback state={state} />
    </form>
  );
}

export function RejectTransferForm({ requestId }: { requestId: string }) {
  const [state, formAction, pending] = useActionState<ActionState, FormData>(
    rejectTransferAction,
    null,
  );
  const [reason, setReason] = useState("");

  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="requestId" value={requestId} />
      <div className="space-y-1">
        <label htmlFor={`reject-reason-${requestId}`} className="text-sm font-medium">
          {copy.rejectReasonLabel}
        </label>
        <textarea
          id={`reject-reason-${requestId}`}
          name="reason"
          rows={3}
          maxLength={1000}
          required
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          className={inputClass}
        />
      </div>
      <button type="submit" disabled={pending || reason.trim().length === 0} className={dangerButton}>
        {pending ? copy.working : copy.rejectAction}
      </button>
      <FormFeedback state={state} />
    </form>
  );
}