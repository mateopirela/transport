import type { ReactNode } from "react";

export type ReviewHistoryDecision = "approve" | "reject" | "request_correction";

export interface ReviewHistoryEntry {
  id: string;
  decision: ReviewHistoryDecision;
  reason: string | null;
  reviewerName: string | null;
  createdAt: string;
  documentLabel?: string | null;
}

export interface ReviewHistoryLabels {
  title: string;
  empty: string;
  reasonLabel: string;
  reviewerFallback: string;
  decisions: Record<ReviewHistoryDecision, string>;
}

export interface ReviewHistoryProps {
  entries: ReviewHistoryEntry[];
  labels: ReviewHistoryLabels;
  className?: string;
}

const DECISION_DOT_CLASS: Record<ReviewHistoryDecision, string> = {
  approve: "bg-green-600",
  reject: "bg-red-600",
  request_correction: "bg-amber-500",
};

const DECISION_TEXT_CLASS: Record<ReviewHistoryDecision, string> = {
  approve: "text-green-700",
  reject: "text-red-700",
  request_correction: "text-amber-700",
};

const dateFormatter = new Intl.DateTimeFormat("es-MX", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/Monterrey",
});

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return dateFormatter.format(date);
}

export function ReviewHistory({
  entries,
  labels,
  className,
}: ReviewHistoryProps): ReactNode {
  return (
    <section className={className} aria-labelledby="review-history-title">
      <h2 id="review-history-title" className="text-lg font-semibold">
        {labels.title}
      </h2>

      {entries.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">{labels.empty}</p>
      ) : (
        <ol className="mt-4 space-y-4 border-l border-border pl-6">
          {entries.map((entry) => (
            <li key={entry.id} className="relative">
              <span
                aria-hidden="true"
                className={`absolute -left-[31px] top-1.5 h-2.5 w-2.5 rounded-full ${DECISION_DOT_CLASS[entry.decision]}`}
              />
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span
                  className={`text-sm font-medium ${DECISION_TEXT_CLASS[entry.decision]}`}
                >
                  {labels.decisions[entry.decision]}
                </span>
                {entry.documentLabel ? (
                  <span className="text-sm text-muted-foreground">
                    · {entry.documentLabel}
                  </span>
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground">
                {entry.reviewerName ?? labels.reviewerFallback} ·{" "}
                <time dateTime={entry.createdAt}>
                  {formatDate(entry.createdAt)}
                </time>
              </p>
              {entry.reason ? (
                <p className="mt-1 text-sm">
                  <span className="font-medium">{labels.reasonLabel}: </span>
                  {entry.reason}
                </p>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export default ReviewHistory;