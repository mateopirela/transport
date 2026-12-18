import Link from "next/link";
import { notFound } from "next/navigation";

import {
  classifyManualReview,
  isDirectoryEntityKind,
  logisticsDirectoryCopy as copy,
} from "@transport/shared";

import { ReviewActionsForm } from "@/components/logistics/review-actions-form";
import { ReviewHistory } from "@/components/logistics/review-history";
import { getDirectoryEntityDetail } from "@/lib/logistics/directory";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ kind: string; id: string }>;
};

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("es-MX", {
    dateStyle: "medium",
    timeZone: "America/Monterrey",
  }).format(date);
}

export default async function DirectoryEntityDetailPage({ params }: PageProps) {
  const { kind, id } = await params;

  if (!isDirectoryEntityKind(kind)) {
    notFound();
  }

  const detail = await getDirectoryEntityDetail(kind, id);
  if (!detail) {
    notFound();
  }

  const { entity, documents, history } = detail;

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <Link
          href="/logistica/directorio"
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          {copy.detail.back}
        </Link>
        <h1 className="text-2xl font-semibold">{entity.name}</h1>
        <p className="text-sm text-muted-foreground">
          {copy.entityKinds[kind]} · {copy.verificationStatus[entity.verificationStatus]}
        </p>
      </div>

      <section aria-labelledby="documents-heading" className="space-y-4">
        <h2 id="documents-heading" className="text-lg font-medium">
          {copy.detail.documentsTitle}
        </h2>

        {documents.length === 0 ? (
          <p className="rounded-md border p-4 text-sm text-muted-foreground">
            {copy.detail.noDocuments}
          </p>
        ) : (
          <ul className="space-y-4">
            {documents.map((doc) => {
              const review = classifyManualReview({
                status: doc.status,
                validable: doc.signals.validable,
                inconsistencies: doc.signals.inconsistencies,
                requiresSpecialAuthorization: doc.signals.requiresSpecialAuthorization,
              });

              return (
                <li key={doc.id} className="space-y-3 rounded-md border p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="font-medium">{doc.typeLabel}</h3>
                      <p className="text-sm text-muted-foreground">
                        {copy.documentStatus[doc.status]} · {copy.detail.expiresAt}{" "}
                        {formatDate(doc.expiresAt)}
                      </p>
                    </div>
                    <Link
                      href={`/logistica/documentos/${doc.id}/archivo`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm underline underline-offset-4"
                    >
                      {copy.detail.openFile}
                    </Link>
                  </div>

                  <div className="space-y-1">
                    <h4 className="text-sm font-medium">{copy.detail.signalsTitle}</h4>
                    <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                      <li>
                        {doc.signals.validable
                          ? copy.detail.signals.validable
                          : copy.detail.signals.notValidable}
                      </li>
                      {doc.signals.inconsistencies.map((message) => (
                        <li key={message}>{message}</li>
                      ))}
                      {doc.signals.requiresSpecialAuthorization ? (
                        <li>{copy.detail.signals.specialAuthorization}</li>
                      ) : null}
                      {doc.signals.validable &&
                      doc.signals.inconsistencies.length === 0 &&
                      !doc.signals.requiresSpecialAuthorization ? (
                        <li>{copy.detail.signals.noIssues}</li>
                      ) : null}
                    </ul>
                  </div>

                  {review.requiresReview ? (
                    <ReviewActionsForm
                      documentId={doc.id}
                      entityKind={kind}
                      entityId={id}
                    />
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      {copy.detail.noReviewNeeded}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="history-heading" className="space-y-4">
        <h2 id="history-heading" className="text-lg font-medium">
          {copy.history.title}
        </h2>
        <ReviewHistory entries={history} />
      </section>
    </div>
  );
}