import type { ReactNode } from "react";

export type LoadChangeRequestStatus = "pending" | "approved" | "rejected";

export interface LoadChangeRequestView {
  id: string;
  status: LoadChangeRequestStatus;
  createdAt: string;
  resolvedAt?: string | null;
  /** Human-readable labels of the fields that changed (already localized). */
  changedFields: string[];
  /** Note left by Logística when approving or rejecting. */
  reviewNote?: string | null;
}

export interface LoadChangeRequestCopy {
  /** Section heading, e.g. "Cambios en revisión". */
  title: string;
  /** Notice shown while a major change awaits review by Logística. */
  pendingNotice: string;
  /** Label before the list of changed fields. */
  changedFieldsLabel: string;
  /** Label before the review note. */
  reviewNoteLabel: string;
  /** Label before the creation date. */
  requestedOnLabel: string;
  /** Label before the resolution date. */
  resolvedOnLabel: string;
  statusLabels: Record<LoadChangeRequestStatus, string>;
}

export interface LoadChangeRequestProps {
  requests: LoadChangeRequestView[];
  copy: LoadChangeRequestCopy;
  /** Optional extra content (e.g. a link to the edit page). */
  children?: ReactNode;
}

const STATUS_STYLES: Record<LoadChangeRequestStatus, string> = {
  pending: "border-amber-300 bg-amber-50 text-amber-900",
  approved: "border-green-300 bg-green-50 text-green-900",
  rejected: "border-red-300 bg-red-50 text-red-900",
};

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("es-MX", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export function LoadChangeRequest({
  requests,
  copy,
  children,
}: LoadChangeRequestProps) {
  if (requests.length === 0) return null;

  const sorted = [...requests].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
  const hasPending = sorted.some((request) => request.status === "pending");

  return (
    <section aria-labelledby="load-change-requests-title" className="space-y-3">
      <h2 id="load-change-requests-title" className="text-base font-semibold">
        {copy.title}
      </h2>

      {hasPending ? (
        <p
          role="status"
          className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
        >
          {copy.pendingNotice}
        </p>
      ) : null}

      <ul className="space-y-2">
        {sorted.map((request) => (
          <li
            key={request.id}
            className={`rounded-md border px-3 py-2 text-sm ${STATUS_STYLES[request.status]}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">
                {copy.statusLabels[request.status]}
              </span>
              <span className="text-xs">
                {copy.requestedOnLabel} {formatDate(request.createdAt)}
              </span>
            </div>

            {request.changedFields.length > 0 ? (
              <p className="mt-1">
                <span className="font-medium">{copy.changedFieldsLabel}</span>{" "}
                {request.changedFields.join(", ")}
              </p>
            ) : null}

            {request.resolvedAt ? (
              <p className="mt-1 text-xs">
                {copy.resolvedOnLabel} {formatDate(request.resolvedAt)}
              </p>
            ) : null}

            {request.reviewNote ? (
              <p className="mt-1">
                <span className="font-medium">{copy.reviewNoteLabel}</span>{" "}
                {request.reviewNote}
              </p>
            ) : null}
          </li>
        ))}
      </ul>

      {children}
    </section>
  );
}