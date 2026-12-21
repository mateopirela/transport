import { createClient } from "@/lib/supabase/server";
import { clientTeamCopy } from "@transport/shared";
import { ControlTransferForms } from "@/components/admin/control-transfer-forms";

export const dynamic = "force-dynamic";

const DOCUMENTS_BUCKET = "company-control-documents";
const SIGNED_URL_SECONDS = 10 * 60;

type TransferStatus = "pending" | "verified" | "approved" | "rejected";

interface TransferRow {
  id: string;
  company_id: string;
  status: TransferStatus;
  legal_rep_name: string;
  legal_rep_email: string | null;
  identity_document_path: string | null;
  power_of_attorney_path: string | null;
  incorporation_document_path: string | null;
  rejection_reason: string | null;
  created_at: string;
  reviewed_at: string | null;
  companies: { legal_name: string | null } | null;
}

interface TransferView extends TransferRow {
  identityUrl: string | null;
  powerUrl: string | null;
  incorporationUrl: string | null;
}

const STATUS_ORDER: Record<TransferStatus, number> = {
  pending: 0,
  verified: 1,
  approved: 2,
  rejected: 3,
};

function formatDate(value: string | null): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat("es-MX", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export default async function AdminTransfersPage() {
  const copy = clientTeamCopy.controlTransfer;
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("company_control_transfer_requests")
    .select(
      "id, company_id, status, legal_rep_name, legal_rep_email, identity_document_path, power_of_attorney_path, incorporation_document_path, rejection_reason, created_at, reviewed_at, companies(legal_name)",
    )
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    return (
      <main className="mx-auto max-w-5xl space-y-4 p-6">
        <h1 className="text-2xl font-semibold">{copy.adminTitle}</h1>
        <p role="alert" className="text-sm text-red-600">
          {copy.loadError}
        </p>
      </main>
    );
  }

  const rows = ((data ?? []) as unknown as TransferRow[])
    .slice()
    .sort((a, b) => {
      const byStatus = STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
      if (byStatus !== 0) return byStatus;
      return a.created_at < b.created_at ? 1 : -1;
    });

  async function sign(path: string | null): Promise<string | null> {
    if (!path) return null;
    const { data: signed } = await supabase.storage
      .from(DOCUMENTS_BUCKET)
      .createSignedUrl(path, SIGNED_URL_SECONDS);
    return signed?.signedUrl ?? null;
  }

  const requests: TransferView[] = await Promise.all(
    rows.map(async (row) => ({
      ...row,
      identityUrl: await sign(row.identity_document_path),
      powerUrl: await sign(row.power_of_attorney_path),
      incorporationUrl: await sign(row.incorporation_document_path),
    })),
  );

  const documentLinks = (request: TransferView) =>
    [
      { label: copy.documentIdentity, url: request.identityUrl },
      { label: copy.documentPower, url: request.powerUrl },
      { label: copy.documentIncorporation, url: request.incorporationUrl },
    ] as const;

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">{copy.adminTitle}</h1>
        <p className="text-sm text-muted-foreground">{copy.adminIntro}</p>
      </header>

      {requests.length === 0 ? (
        <p className="text-sm text-muted-foreground">{copy.adminEmpty}</p>
      ) : (
        <ul className="space-y-4">
          {requests.map((request) => (
            <li
              key={request.id}
              className="space-y-4 rounded-lg border p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-lg font-medium">
                    {request.companies?.legal_name ?? request.company_id}
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    {copy.requestedAt}: {formatDate(request.created_at)}
                  </p>
                </div>
                <span className="rounded-full border px-3 py-1 text-xs font-medium">
                  {copy.statusLabels[request.status]}
                </span>
              </div>

              <dl className="grid gap-2 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-muted-foreground">
                    {copy.legalRepName}
                  </dt>
                  <dd>{request.legal_rep_name}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">
                    {copy.legalRepEmail}
                  </dt>
                  <dd>{request.legal_rep_email ?? "—"}</dd>
                </div>
                {request.reviewed_at ? (
                  <div>
                    <dt className="text-muted-foreground">{copy.reviewedAt}</dt>
                    <dd>{formatDate(request.reviewed_at)}</dd>
                  </div>
                ) : null}
                {request.rejection_reason ? (
                  <div>
                    <dt className="text-muted-foreground">
                      {copy.rejectionReason}
                    </dt>
                    <dd>{request.rejection_reason}</dd>
                  </div>
                ) : null}
              </dl>

              <div className="space-y-2">
                <h3 className="text-sm font-medium">{copy.documentsTitle}</h3>
                <ul className="flex flex-wrap gap-3 text-sm">
                  {documentLinks(request).map((doc) => (
                    <li key={doc.label}>
                      {doc.url ? (
                        <a
                          href={doc.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline"
                        >
                          {doc.label}
                        </a>
                      ) : (
                        <span className="text-muted-foreground">
                          {doc.label}: {copy.documentMissing}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>

              {request.status === "pending" || request.status === "verified" ? (
                <ControlTransferForms
                  requestId={request.id}
                  status={request.status}
                  companyName={request.companies?.legal_name ?? ""}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}