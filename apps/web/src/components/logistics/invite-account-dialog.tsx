"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { logisticsDirectoryCopy } from "@transport/shared";
import { inviteAccount } from "@/lib/logistics/review-actions";

type InviteKind = "client" | "carrier";

type InviteResult = { ok: true } | { ok: false; error: string };

export function InviteAccountDialog({ className }: { className?: string }) {
  const copy = logisticsDirectoryCopy.invite;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const kindId = useId();
  const contactId = useId();
  const errorId = useId();

  const [kind, setKind] = useState<InviteKind>("client");
  const [contact, setContact] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => {
      setError(null);
      setSuccess(null);
      setContact("");
      setKind("client");
    };
    dialog.addEventListener("close", handleClose);
    return () => dialog.removeEventListener("close", handleClose);
  }, []);

  function openDialog() {
    dialogRef.current?.showModal();
  }

  function closeDialog() {
    dialogRef.current?.close();
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError(null);
    setSuccess(null);

    const trimmed = contact.trim();
    if (trimmed.length === 0) {
      setError(copy.errors.contactRequired);
      return;
    }

    startTransition(async () => {
      try {
        const result = (await inviteAccount({
          kind,
          contact: trimmed,
        })) as InviteResult;
        if (result.ok) {
          setSuccess(copy.success);
          setContact("");
        } else {
          setError(result.error);
        }
      } catch {
        setError(copy.errors.generic);
      }
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={openDialog}
        className={
          className ??
          "inline-flex items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
        }
      >
        {copy.trigger}
      </button>

      <dialog
        ref={dialogRef}
        aria-labelledby={`${kindId}-title`}
        className="w-full max-w-md rounded-lg border border-neutral-200 bg-white p-0 shadow-xl backdrop:bg-black/40"
      >
        <form onSubmit={handleSubmit} className="flex flex-col gap-4 p-6" noValidate>
          <div>
            <h2 id={`${kindId}-title`} className="text-lg font-semibold">
              {copy.title}
            </h2>
            <p className="mt-1 text-sm text-neutral-600">{copy.description}</p>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={kindId} className="text-sm font-medium">
              {copy.kindLabel}
            </label>
            <select
              id={kindId}
              value={kind}
              onChange={(e) => setKind(e.target.value as InviteKind)}
              disabled={pending}
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
            >
              <option value="client">{copy.kinds.client}</option>
              <option value="carrier">{copy.kinds.carrier}</option>
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={contactId} className="text-sm font-medium">
              {copy.contactLabel}
            </label>
            <input
              id={contactId}
              type="text"
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              disabled={pending}
              placeholder={copy.contactPlaceholder}
              autoComplete="off"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
            />
          </div>

          {error ? (
            <p id={errorId} role="alert" className="text-sm text-red-600">
              {error}
            </p>
          ) : null}
          {success ? (
            <p role="status" className="text-sm text-green-700">
              {success}
            </p>
          ) : null}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={closeDialog}
              disabled={pending}
              className="rounded-md border border-neutral-300 px-4 py-2 text-sm"
            >
              {copy.close}
            </button>
            <button
              type="submit"
              disabled={pending}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
            >
              {pending ? copy.sending : copy.submit}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}