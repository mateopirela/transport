import Link from "next/link";

export type DirectoryEntityKind = "client" | "carrier" | "vehicle" | "operator";

export interface DirectoryTableRow {
  id: string;
  kind: DirectoryEntityKind;
  name: string;
  subtitle?: string | null;
  /** Verification status key, e.g. "verified", "pending", "rejected". */
  status: string;
  /** Documents awaiting manual review for this entity. */
  pendingCount: number;
}

export interface DirectoryTableLabels {
  name: string;
  status: string;
  pending: string;
  actions: string;
  open: string;
  empty: string;
  /** Label per verification status key. Unknown keys fall back to the raw key. */
  statuses: Readonly<Record<string, string>>;
  /** Accessible label for the pending counter, e.g. "Pendientes de revisión". */
  pendingAria: string;
}

interface DirectoryTableProps {
  rows: readonly DirectoryTableRow[];
  labels: DirectoryTableLabels;
}

const STATUS_TONES: Readonly<Record<string, string>> = {
  verified: "bg-green-100 text-green-800",
  approved: "bg-green-100 text-green-800",
  validated: "bg-green-100 text-green-800",
  pending: "bg-amber-100 text-amber-800",
  in_review: "bg-amber-100 text-amber-800",
  manual_review: "bg-amber-100 text-amber-800",
  needs_correction: "bg-orange-100 text-orange-800",
  rejected: "bg-red-100 text-red-800",
  suspended: "bg-red-100 text-red-800",
  unverified: "bg-gray-100 text-gray-700",
};

const DEFAULT_TONE = "bg-gray-100 text-gray-700";

export function VerificationStatusPill({
  status,
  labels,
}: {
  status: string;
  labels: Readonly<Record<string, string>>;
}) {
  const tone = STATUS_TONES[status] ?? DEFAULT_TONE;
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${tone}`}
      data-status={status}
    >
      {labels[status] ?? status}
    </span>
  );
}

export function DirectoryTable({ rows, labels }: DirectoryTableProps) {
  if (rows.length === 0) {
    return (
      <div
        className="rounded-lg border border-dashed p-8 text-center text-sm text-gray-600"
        data-testid="directory-empty"
      >
        {labels.empty}
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="min-w-full divide-y text-sm" data-testid="directory-table">
        <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-600">
          <tr>
            <th scope="col" className="px-4 py-3">
              {labels.name}
            </th>
            <th scope="col" className="px-4 py-3">
              {labels.status}
            </th>
            <th scope="col" className="px-4 py-3">
              {labels.pending}
            </th>
            <th scope="col" className="px-4 py-3 text-right">
              {labels.actions}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y bg-white">
          {rows.map((row) => {
            const href = `/logistica/directorio/${row.kind}/${row.id}`;
            return (
              <tr key={`${row.kind}:${row.id}`} data-testid="directory-row">
                <td className="px-4 py-3">
                  <Link href={href} className="font-medium hover:underline">
                    {row.name}
                  </Link>
                  {row.subtitle ? <div className="text-xs text-gray-500">{row.subtitle}</div> : null}
                </td>
                <td className="px-4 py-3">
                  <VerificationStatusPill status={row.status} labels={labels.statuses} />
                </td>
                <td className="px-4 py-3">
                  {row.pendingCount > 0 ? (
                    <span
                      className="inline-flex min-w-6 items-center justify-center rounded-full bg-amber-500 px-2 py-0.5 text-xs font-semibold text-white"
                      aria-label={`${labels.pendingAria}: ${row.pendingCount}`}
                      data-testid="pending-count"
                    >
                      {row.pendingCount}
                    </span>
                  ) : (
                    <span className="text-gray-400" aria-hidden="true">
                      0
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-right">
                  <Link href={href} className="text-sm font-medium text-blue-700 hover:underline">
                    {labels.open}
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}