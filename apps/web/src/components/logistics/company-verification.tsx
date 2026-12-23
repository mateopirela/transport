import {
  companyFiscalFieldLabels,
  companyReadyToApprove,
  csfCheckCopy,
  csfQrCopy,
  csfQrState,
  documentQrKind,
  formatDate,
  formatDateTime,
  ineQrCopy,
  ineQrState,
  logisticsCompanyDecisions,
  logisticsVerificationCopy,
  VERIFICATION_FILE_PAGE_SIZE,
  rfcReviewCopy,
  rfcReviewIssue,
  toMexicoCityDate,
  verificationStatusLabels,
  type CompanyFiscalColumn,
  type CsfCheck,
  type VerificationCompanyFile,
  type VerificationDocumentsPage,
  type VerificationDocument,
} from '@transport/shared';
import { ExternalLink } from 'lucide-react';

import { DocumentSignals } from '@/components/admin/document-signals';
import { Pager } from '@/components/pager';
import { SatListingAlerts, SatListings } from '@/components/admin/sat-listings';
import { textLink } from '@/components/page-section';
import { Notice } from '@/components/ui/notice';
import { Pill, type PillTone } from '@/components/ui/pill';
import { Panel } from '@/components/ui/panel';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import { StatusBadge } from '@/components/verification';
import { groupRow } from '@/components/ui/variants';
import { ScrollToDocument } from '@/components/logistics/scroll-to-document';
import {
  LogisticsCompanyDecisionForm,
  LogisticsDocumentDecisionForm,
  RevertAutomaticApprovalForm,
} from '@/components/logistics/verification-forms';
import { logisticsDocumentFileHref } from '@/lib/routing';
import { cn } from '@/lib/utils';

const c = logisticsVerificationCopy;
const f = c.file;
const link = `inline-flex items-center gap-1 text-subhead ${textLink}`;

const CHECK_TONE: Record<CsfCheck['state'], PillTone> = {
  checking: 'pending',
  passed: 'done',
  partial: 'pending',
  mismatch: 'problem',
  unreadable: 'pending',
  unreachable: 'pending',
};

/** What the server found when it compared the constancia with the SAT (M3). */
function SourceCheck({ check }: { check: CsfCheck }) {
  const k = csfCheckCopy.check;
  const a = csfCheckCopy.approvals;
  return (
    <div className="space-y-1.5" data-testid="csf-check">
      <p className="flex flex-wrap items-center gap-2 text-subhead text-text">
        {k.title}: <Pill tone={CHECK_TONE[check.state]}>{k.states[check.state]}</Pill>
        {check.checkedAt && (
          <span className="text-footnote text-text-dim">
            {k.checkedAt(formatDateTime(check.checkedAt))}
          </span>
        )}
      </p>
      {check.reasons.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-subhead text-text">
          {check.reasons.map((reason) => (
            <li key={reason}>{k.reasons[reason]}</li>
          ))}
        </ul>
      )}
      {check.revertedAt ? (
        <p className="text-subhead text-text-dim">
          {a.revertedDocument(formatDateTime(check.revertedAt))}
        </p>
      ) : (
        check.approvedAt && (
          <p className="text-subhead text-text-dim">
            {a.document(formatDateTime(check.approvedAt))}
          </p>
        )
      )}
      {check.qrUrl && (
        <a href={check.qrUrl} target="_blank" rel="noopener noreferrer" className={link}>
          {k.openRead}
          <ExternalLink aria-hidden className="size-3.5" />
        </a>
      )}
    </div>
  );
}

/** File link, QR links and, while pending, the signals and the decision form of one document. */
function DocumentRow({
  document,
  companyId,
  companyRfc,
}: {
  document: VerificationDocument;
  companyId: string;
  companyRfc: string;
}) {
  const ineQr = ineQrState(document.requirementCode, document.ineQrUrl);
  const csfQr = csfQrState(document.requirementCode, document.csfQrUrl);
  const qrKind = documentQrKind(document.requirementCode);
  const pending = document.status === 'pending_review';
  return (
    <li id={`doc-${document.id}`} className={cn(groupRow, 'scroll-mt-32 space-y-3 px-4 py-3.5')}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="text-body text-text">
            {document.requirementName}
            <span className="ml-2 text-footnote text-text-dim">
              {f.owners[document.ownerType]}
              {document.ownerLabel ? ` · ${document.ownerLabel}` : ''}
            </span>
          </p>
          <p className="text-subhead text-text-dim">
            {f.submitted(formatDateTime(document.submittedAt))}
            {document.expiresAt ? ` · ${f.expires(formatDate(document.expiresAt))}` : ''}
          </p>
        </div>
        <StatusBadge state={document.status} kind="verification" />
      </div>
      {document.reviewNotes &&
        (document.status === 'rejected' || document.status === 'correction_requested') && (
          <p className="text-subhead text-text">
            <span className="text-text-dim">{f.reason}: </span>
            {document.reviewNotes}
          </p>
        )}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <a
          href={logisticsDocumentFileHref(document.id)}
          target="_blank"
          rel="noopener noreferrer"
          className={link}
        >
          {f.viewFile}
          <ExternalLink aria-hidden className="size-3.5" />
        </a>
        {ineQr.state === 'scanned' && (
          <a href={ineQr.url} target="_blank" rel="noopener noreferrer" className={link}>
            {ineQrCopy.open}
            <ExternalLink aria-hidden className="size-3.5" />
          </a>
        )}
        {ineQr.state === 'missing' && (
          <span className="text-subhead text-text-dim">{ineQrCopy.missing}</span>
        )}
        {csfQr.state === 'scanned' && (
          <a href={csfQr.url} target="_blank" rel="noopener noreferrer" className={link}>
            {csfQrCopy.open}
            <ExternalLink aria-hidden className="size-3.5" />
          </a>
        )}
        {csfQr.state === 'missing' && (
          <span className="text-subhead text-text-dim">{csfQrCopy.missing}</span>
        )}
      </div>
      {document.sourceCheck && <SourceCheck check={document.sourceCheck} />}
      {pending && qrKind && (
        <DocumentSignals
          // A replacement of the document starts with nothing typed.
          key={document.id}
          kind={qrKind}
          companyRfc={companyRfc}
          qrUrl={csfQr.state === 'scanned' ? csfQr.url : null}
        />
      )}
      {pending && (
        <LogisticsDocumentDecisionForm
          documentId={document.id}
          companyId={companyId}
          requiresExpiry={document.requiresExpiry}
          expiresOn={document.expiresAt ? toMexicoCityDate(document.expiresAt) : undefined}
        />
      )}
      {document.status === 'approved' &&
        document.reviewSource === 'automatic' &&
        document.sourceCheck?.approvedAt && (
          <RevertAutomaticApprovalForm documentId={document.id} companyId={companyId} />
        )}
    </li>
  );
}

/**
 * The verification of a company for the reviewer of Logística (L9): the
 * company decision, each document with its file, its QR, the authenticity
 * signals and the decision, the public lists of the SAT and the history. All
 * of it comes from one RPC that checks the caller in Postgres and audits the
 * consult; the decisions are RPCs too. A constancia approved on its own (M3)
 * says so and can be sent back to the queue.
 */
export function CompanyVerification({
  file,
  documents,
  targetId,
  targetMissing,
  pageHref,
}: {
  file: VerificationCompanyFile;
  /** The page of documents to show: all of them are reachable (M2b). */
  documents: VerificationDocumentsPage;
  /** The document the URL pointed to, when it is on this page. */
  targetId: string | null;
  /** The URL pointed to a document that is not of this company. */
  targetMissing: boolean;
  pageHref: (page: number) => string;
}) {
  const { company } = file;
  const decisions = logisticsCompanyDecisions(company.status);
  const missingFiscal = company.missingFields
    .map((column) => companyFiscalFieldLabels[column as CompanyFiscalColumn] ?? column)
    .join(', ');
  const rfcIssue = rfcReviewIssue(company.rfc, company.taxpayerType ?? undefined);
  const ready = companyReadyToApprove(file);
  return (
    <div className="space-y-6" data-testid="company-verification">
      {rfcIssue && (
        <Notice tone="attention">
          {rfcIssue === 'personType'
            ? company.taxpayerType && rfcReviewCopy.issues.personType(company.taxpayerType)
            : rfcReviewCopy.issues[rfcIssue]}
        </Notice>
      )}
      <SatListingAlerts rows={file.satListings} />

      <Panel title={f.sectionCompany}>
        <div className="space-y-4 p-5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge state={company.status} kind="verification" />
          </div>
          {company.statusReason && (
            <p className="text-subhead text-text">
              <span className="text-text-dim">{f.companyStatusReason}: </span>
              {company.statusReason}
            </p>
          )}
          <dl className="grid gap-2 text-subhead sm:grid-cols-2">
            <div>
              <dt className="text-footnote text-text-dim">{f.legalRepresentative}</dt>
              <dd className="text-text">{company.legalRepresentativeName ?? f.notEntered}</dd>
            </div>
            <div>
              <dt className="text-footnote text-text-dim">{f.fiscalAddress}</dt>
              <dd className="text-text">{company.address ?? f.notEntered}</dd>
            </div>
          </dl>
          {missingFiscal && <Notice tone="attention">{f.missingFields(missingFiscal)}</Notice>}
          {file.missingDocuments.length > 0 && (
            <Notice tone="attention">{f.missingDocuments(file.missingDocuments.join(', '))}</Notice>
          )}
          {decisions.length > 0 ? (
            <>
              <LogisticsCompanyDecisionForm companyId={company.id} decisions={decisions} />
              {!ready && <p className="text-footnote text-text-dim">{f.readyHint}</p>}
            </>
          ) : (
            <p className="text-subhead text-text-dim">{f.notReviewable}</p>
          )}
        </div>
      </Panel>

      <div id="revision" className="scroll-mt-24">
        <Panel title={f.sectionDocuments}>
          {targetId && documents.targetFound && <ScrollToDocument documentId={targetId} />}
          {targetMissing && (
            <div className="p-4 pb-0">
              <Notice tone="attention">{f.targetMissing}</Notice>
            </div>
          )}
          {documents.total === 0 ? (
            <p className="p-5 text-subhead text-text-dim">{f.documentsEmpty}</p>
          ) : documents.items.length === 0 ? null : (
            <ul>
              {documents.items.map((document) => (
                <DocumentRow
                  key={document.id}
                  document={document}
                  companyId={company.id}
                  companyRfc={company.rfc}
                />
              ))}
            </ul>
          )}
          {documents.total > 0 && (
            <div className="border-t p-3 empty:hidden">
              <Pager
                page={documents.page}
                pageSize={VERIFICATION_FILE_PAGE_SIZE}
                shown={documents.items.length}
                total={documents.total}
                href={pageHref}
              />
            </div>
          )}
        </Panel>
      </div>

      <SatListings rows={file.satListings} />

      <Panel title={f.sectionHistory}>
        {file.history.length === 0 ? (
          <p className="p-5 text-subhead text-text-dim">{c.history.empty}</p>
        ) : (
          <Table
            cards
            className="border-0"
            headers={[
              c.history.columns.when,
              c.history.columns.what,
              c.history.columns.decision,
              c.history.columns.who,
              c.history.columns.notes,
            ]}
          >
            {file.history.map((entry) => (
              <TableRow key={entry.id}>
                <TableCell primary className="whitespace-nowrap tabular-nums">
                  {formatDateTime(entry.createdAt)}
                </TableCell>
                <TableCell label={c.history.columns.what}>
                  {entry.subject === 'company'
                    ? c.history.company
                    : (entry.requirementName ?? c.history.company)}
                </TableCell>
                <TableCell label={c.history.columns.decision}>
                  {verificationStatusLabels[entry.status]}
                  {entry.source === 'automatic' ? ` · ${c.history.source.automatic}` : ''}
                </TableCell>
                <TableCell label={c.history.columns.who}>
                  {entry.reviewerName ??
                    (entry.source === 'automatic'
                      ? csfCheckCopy.approvals.reviewer
                      : c.history.byUnknown)}
                  {entry.reviewerRole && c.history.roles[entry.reviewerRole]
                    ? ` · ${c.history.roles[entry.reviewerRole]}`
                    : ''}
                </TableCell>
                <TableCell label={c.history.columns.notes}>{entry.notes ?? '—'}</TableCell>
              </TableRow>
            ))}
          </Table>
        )}
      </Panel>
    </div>
  );
}
