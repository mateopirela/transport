"use client";

import { useState, useTransition } from "react";

export type TripDocumentKind =
  | "insurance"
  | "service_order"
  | "carta_porte"
  | "evidence";

export type TripDocumentVerificationStatus =
  | "verified"
  | "pending"
  | "failed"
  | "manual_approved"
  | "manual_rejected";

export type TripDocumentReviewDecision = "approve" | "reject";

export interface TripDocumentItem {
  id: string;
  kind: TripDocumentKind;
  name: string;
  required: boolean;
  verificationStatus: TripDocumentVerificationStatus;
  url?: string | null;
  reviewNote?: string | null;
}

export interface TripDocumentReviewInput {
  tripId: string;
  documentId: string;
  decision: TripDocumentReviewDecision;
  note: string;
}

export interface TripDocumentReviewResult {
  ok: boolean;
  error?: string;
}

export interface TripDocumentsReviewCopy {
  title: string;
  empty: string;
  required: string;
  optional: string;
  approve: string;
  reject: string;
  confirm: string;
  cancel: string;
  noteLabel: string;
  notePlaceholder: string;
  noteRequired: string;
  open: string;
  genericError: string;
  kinds: Record<TripDocumentKind, string>;
  statuses: Record<TripDocumentVerificationStatus, string>;
}

export interface TripDocumentsReviewProps {
  tripId: string;
  documents: TripDocumentItem[];
  copy: TripDocumentsReviewCopy;
  /** Whether the current user may review documents manually. */
  canReview: boolean;
  /** Server action that performs the review through an RPC. */
  onReview: (
    input: TripDocumentReviewInput,
  ) => Promise<TripDocumentReviewResult>;
}

const STATUS_STYLES: Record<TripDocumentVerificationStatus, string> = {
  verified: "bg-green-100 text-green-800",
  manual_approved: "bg-green-100 text-green-800",
  pending: "bg-yellow-100 text-yellow-800",
  failed: "bg-red-100 text-red-800",
  manual_rejected: "bg-red-100 text-red-800",
};

function needsManualReview(status: TripDocumentVerificationStatus): boolean {
  return status === "pending" || status === "failed";
}

export function TripDocumentsReview({
  tripId,
  documents,
  copy,
  canReview,
  onReview,
}: TripDocumentsReviewProps) {
  const [isPending, startTransition] = useTransition();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [decision, setDecision] = useState<TripDocumentReviewDecision | null>(
    null,
  );
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  function startReview(
    documentId: string,
    nextDecision: TripDocumentReviewDecision,
  ) {
    setActiveId(documentId);
    setDecision(nextDecision);
    setNote("");
    setError(null);
  }

  function cancelReview() {
    setActiveId(null);
    setDecision(null);
    setNote("");
    setError(null);
  }

  function submitReview() {
    if (!activeId || !decision) return;
    const trimmed = note.trim();
    if (decision === "reject" && trimmed.length === 0) {
      setError(copy.noteRequired);
      return;
    }
    setError(null);
    startTransition(async () => {
      try {
        const result = await onReview({
          tripId,
          documentId: activeId,
          decision,
          note: trimmed,
        });
        if (result.ok) {
          cancelReview();
        } else {
          setError(result.error ?? copy.genericError);
        }
      } catch {
        setError(copy.genericError);
      }
    });
  }

  return (
    <section aria-labelledby="trip-documents-title" className="space-y-3">
      <h2 id="trip-documents-title" className="text-lg font-semibold">
        {copy.title}
      </h2>

      {documents.length === 0 ? (
        <p className="text-sm text-gray-600">{copy.empty}</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {documents.map((doc) => {
            const isActive = activeId === doc.id;
            const showActions = canReview && needsManualReview(doc.verificationStatus);
            return (
              <li key={doc.id} className="space-y-2 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-1">
                    <p className="text-sm font-medium">
                      {copy.kinds[doc.kind]}
                      <span className="ml-2 font-normal text-gray-600">
                        {doc.name}
                      </span>
                    </p>
                    <p className="text-xs text-gray-500">
                      {doc.required ? copy.required : copy.optional}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLES[doc.verificationStatus]}`}
                    >
                      {copy.statuses[doc.verificationStatus]}
                    </span>
                    {doc.url ? (
                      <a
                        href={doc.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sm underline"
                      >
                        {copy.open}
                      </a>
                    ) : null}
                  </div>
                </div>

                {doc.reviewNote ? (
                  <p className="text-xs text-gray-600">{doc.reviewNote}</p>
                ) : null}

                {showActions && !isActive ? (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="rounded border px-3 py-1 text-sm"
                      onClick={() => startReview(doc.id, "approve")}
                      disabled={isPending}
                    >
                      {copy.approve}
                    </button>
                    <button
                      type="button"
                      className="rounded border px-3 py-1 text-sm"
                      onClick={() => startReview(doc.id, "reject")}
                      disabled={isPending}
                    >
                      {copy.reject}
                    </button>
                  </div>
                ) : null}

                {isActive ? (
                  <div className="space-y-2">
                    <label
                      htmlFor={`review-note-${doc.id}`}
                      className="block text-sm font-medium"
                    >
                      {copy.noteLabel}
                    </label>
                    <textarea
                      id={`review-note-${doc.id}`}
                      className="w-full rounded border p-2 text-sm"
                      rows={2}
                      value={note}
                      placeholder={copy.notePlaceholder}
                      onChange={(event) => setNote(event.target.value)}
                      disabled={isPending}
                    />
                    {error ? (
                      <p role="alert" className="text-sm text-red-700">
                        {error}
                      </p>
                    ) : null}
                    <div className="flex gap-2">
                      <button
                        type="button"
                        className="rounded border px-3 py-1 text-sm font-medium"
                        onClick={submitReview}
                        disabled={isPending}
                      >
                        {copy.confirm}
                      </button>
                      <button
                        type="button"
                        className="rounded border px-3 py-1 text-sm"
                        onClick={cancelReview}
                        disabled={isPending}
                      >
                        {copy.cancel}
                      </button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}