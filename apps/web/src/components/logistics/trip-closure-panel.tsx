"use client";

import { useState, useTransition } from "react";

import { logisticsCopy } from "@transport/shared";
import type { TripClosureMissingItem } from "@transport/shared";

import { closeTripAction } from "@/lib/logistics/closure-actions";

type TripClosurePanelProps = {
  tripId: string;
  /** Missing items computed with the shared checklist (same logic the RPC enforces). */
  missing: readonly TripClosureMissingItem[];
  /** True when the trip is already closed. */
  closed?: boolean;
  /** Disables the close button when the user lacks the permission. */
  canClose?: boolean;
};

export function TripClosurePanel({
  tripId,
  missing,
  closed = false,
  canClose = true,
}: TripClosurePanelProps) {
  const copy = logisticsCopy.closure;
  const [isPending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [serverMissing, setServerMissing] = useState<
    readonly TripClosureMissingItem[] | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(closed);

  const currentMissing = serverMissing ?? missing;
  const isReady = currentMissing.length === 0;

  function handleClose() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await closeTripAction({ tripId });
        if (result.ok) {
          setDone(true);
          setServerMissing(null);
        } else if (result.missing && result.missing.length > 0) {
          setServerMissing(result.missing);
        } else {
          setError(result.error ?? copy.genericError);
        }
      } catch {
        setError(copy.genericError);
      } finally {
        setConfirming(false);
      }
    });
  }

  if (done) {
    return (
      <section
        aria-labelledby="trip-closure-title"
        className="rounded-lg border p-4"
      >
        <h2 id="trip-closure-title" className="text-lg font-semibold">
          {copy.title}
        </h2>
        <p role="status" className="mt-2 text-sm">
          {copy.closedMessage}
        </p>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="trip-closure-title"
      className="rounded-lg border p-4"
    >
      <h2 id="trip-closure-title" className="text-lg font-semibold">
        {copy.title}
      </h2>

      {isReady ? (
        <p className="mt-2 text-sm">{copy.readyMessage}</p>
      ) : (
        <div className="mt-2">
          <p className="text-sm font-medium">{copy.missingTitle}</p>
          <ul className="mt-2 list-disc pl-5 text-sm">
            {currentMissing.map((item) => (
              <li key={item}>{copy.items[item] ?? item}</li>
            ))}
          </ul>
        </div>
      )}

      {error ? (
        <p role="alert" className="mt-3 text-sm text-red-600">
          {error}
        </p>
      ) : null}

      <div className="mt-4 flex items-center gap-2">
        {confirming ? (
          <>
            <span className="text-sm">{copy.confirmMessage}</span>
            <button
              type="button"
              onClick={handleClose}
              disabled={isPending}
              className="rounded-md bg-black px-3 py-1.5 text-sm text-white disabled:opacity-50"
            >
              {isPending ? copy.closing : copy.confirmButton}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              disabled={isPending}
              className="rounded-md border px-3 py-1.5 text-sm disabled:opacity-50"
            >
              {copy.cancelButton}
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            disabled={!isReady || !canClose || isPending}
            className="rounded-md bg-black px-3 py-1.5 text-sm text-white disabled:opacity-50"
          >
            {copy.closeButton}
          </button>
        )}
      </div>

      {!canClose ? (
        <p className="mt-2 text-xs text-gray-600">{copy.noPermission}</p>
      ) : null}
    </section>
  );
}