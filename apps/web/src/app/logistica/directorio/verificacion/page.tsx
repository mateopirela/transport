import {
  VERIFICATION_PAGE_SIZE,
  companyTypeLabels,
  csfCheckCopy,
  documentOwnerTypeLabels,
  formatDateTime,
  logisticsVerificationCopy,
  parsePageParam,
  parseVerificationQueuePages,
} from '@transport/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { AutomaticApprovalsTable } from '@/components/logistics/automatic-approvals';
import { DirectoryNav } from '@/components/logistics/directory-nav';
import { VerificationChecks } from '@/components/logistics/verification-checks';
import { VerificationGuide } from '@/components/logistics/verification-guide';
import { PageSection } from '@/components/page-section';
import { Pager } from '@/components/pager';
import { buttonVariants } from '@/components/ui/button';
import { Empty } from '@/components/ui/empty';
import { Notice } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import { Pill } from '@/components/ui/pill';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import { canInviteToDirectory, canVerifyDirectory, canViewDirectory } from '@/lib/logistics/access';
import { logisticsContext } from '@/lib/logistics/context';
import {
  AUTOMATIC_APPROVALS_PAGE_SIZE,
  getAutomaticApprovals,
  getVerificationQueuePage,
} from '@/lib/logistics/verification';
import { withParams } from '@/lib/pagination';
import {
  logisticsDirectoryCompanyPath,
  logisticsVerificationDocumentPath,
  paths,
} from '@/lib/routing';

const c = logisticsVerificationCopy;
const col = c.queue.columns;
const rowLink = buttonVariants({ variant: 'secondary', size: 'sm' });

export const metadata: Metadata = { title: c.queue.title };

/**
 * Verificación (L9): the documents and the companies that wait for the manual
 * review. It reads one RPC that checks the caller in Postgres (the principal or
 * `directory.verify`) and audits the consult. The queue puts first what fails
 * an automatic check and then what could not be checked (L-D5). Below, the
 * constancias approved on their own, if there are any (M3, M-D3).
 */
export default async function LogisticsVerificationPage({
  searchParams,
}: PageProps<'/logistica/directorio/verificacion'>) {
  const { supabase, access } = await logisticsContext(paths.logisticsVerification, ['directory']);
  if (!canVerifyDirectory(access)) notFound();
  const params = await searchParams;
  const pages = parseVerificationQueuePages(params);
  const approvalsPage = parsePageParam(params.solas);
  const current = {
    documentos: pages.documents > 1 ? String(pages.documents) : undefined,
    empresas: pages.companies > 1 ? String(pages.companies) : undefined,
    solas: approvalsPage > 1 ? String(approvalsPage) : undefined,
  };
  const result = await Promise.all([
    getVerificationQueuePage(supabase, pages),
    getAutomaticApprovals(supabase, approvalsPage),
  ]).then(
    ([queue, approvals]) => ({ ok: true as const, queue, approvals }),
    () => ({ ok: false as const }),
  );

  return (
    <>
      <PageHeader
        title={c.queue.title}
        description={csfCheckCopy.queue.description(result.ok ? result.approvals.mode : 'off')}
      />
      <DirectoryNav
        current="verification"
        canView={canViewDirectory(access)}
        canVerify
        canInvite={canInviteToDirectory(access)}
      />
      {!result.ok ? (
        <Notice tone="error">{c.queue.loadFailed}</Notice>
      ) : (
        <div className="space-y-10">
          <div className="space-y-3">
            <p className="text-footnote text-text-dim">{c.queue.order}</p>
            <VerificationGuide />
          </div>

          <div id="documentos" className="scroll-mt-24">
            <PageSection
              title={c.queue.documents}
              description={c.queue.documentsCount(result.queue.documents.total)}
            >
              {result.queue.documents.total === 0 ? (
                <Empty title={c.queue.emptyDocuments} />
              ) : (
                <div className="space-y-2">
                  {result.queue.documents.items.length > 0 && (
                    <Table
                      cards
                      headers={[
                        col.document,
                        col.company,
                        col.signals,
                        col.submitted,
                        { label: col.review, srOnly: true },
                      ]}
                    >
                      {result.queue.documents.items.map((doc) => (
                        <TableRow key={doc.id}>
                          <TableCell primary>
                            <span className="block">{doc.requirementName}</span>
                            <span className="block text-footnote font-normal text-text-dim">
                              {documentOwnerTypeLabels[doc.ownerType]}
                              {doc.ownerLabel ? ` · ${doc.ownerLabel}` : ''}
                            </span>
                          </TableCell>
                          <TableCell label={col.company}>
                            <span className="block">{doc.companyName}</span>
                            <span className="block text-footnote text-text-dim">
                              {companyTypeLabels[doc.companyType]}
                            </span>
                          </TableCell>
                          <TableCell label={col.signals}>
                            <VerificationChecks checks={doc.checks} />
                          </TableCell>
                          <TableCell
                            label={col.submitted}
                            className="whitespace-nowrap tabular-nums"
                          >
                            {formatDateTime(doc.submittedAt)}
                          </TableCell>
                          <TableCell action>
                            <Link
                              href={logisticsVerificationDocumentPath(doc.companyId, doc.id)}
                              className={rowLink}
                            >
                              {c.queue.review}
                              <span className="sr-only"> {doc.requirementName}</span>
                            </Link>
                          </TableCell>
                        </TableRow>
                      ))}
                    </Table>
                  )}
                  <Pager
                    page={pages.documents}
                    pageSize={VERIFICATION_PAGE_SIZE}
                    shown={result.queue.documents.items.length}
                    total={result.queue.documents.total}
                    href={(n) =>
                      `${withParams(paths.logisticsVerification, current, { documentos: n > 1 ? n : undefined })}#documentos`
                    }
                  />
                </div>
              )}
            </PageSection>
          </div>

          <div id="empresas" className="scroll-mt-24">
            <PageSection
              title={c.queue.companies}
              description={c.queue.companiesCount(result.queue.companies.total)}
            >
              {result.queue.companies.total === 0 ? (
                <Empty title={c.queue.emptyCompanies} />
              ) : (
                <div className="space-y-2">
                  {result.queue.companies.items.length > 0 && (
                    <Table
                      cards
                      headers={[
                        col.company,
                        col.signals,
                        col.pending,
                        col.submitted,
                        { label: col.review, srOnly: true },
                      ]}
                    >
                      {result.queue.companies.items.map((company) => (
                        <TableRow key={company.id}>
                          <TableCell primary>
                            <span className="block">{company.legalName}</span>
                            <span className="block text-footnote font-normal text-text-dim">
                              {companyTypeLabels[company.type]} · {company.rfc}
                            </span>
                          </TableCell>
                          <TableCell label={col.signals}>
                            <VerificationChecks checks={company.checks} />
                          </TableCell>
                          <TableCell label={col.pending}>
                            <span className="flex flex-wrap gap-1.5">
                              {company.pendingDocuments > 0 && (
                                <Pill tone="pending">
                                  {c.queue.pendingDocuments(company.pendingDocuments)}
                                </Pill>
                              )}
                              {company.correctionDocuments > 0 && (
                                <Pill tone="attention">
                                  {c.queue.correctionDocuments(company.correctionDocuments)}
                                </Pill>
                              )}
                              {company.missingDocuments > 0 && (
                                <Pill tone="attention">
                                  {c.queue.missingDocuments(company.missingDocuments)}
                                </Pill>
                              )}
                            </span>
                          </TableCell>
                          <TableCell
                            label={col.submitted}
                            className="whitespace-nowrap tabular-nums"
                          >
                            {formatDateTime(company.submittedAt)}
                          </TableCell>
                          <TableCell action>
                            <Link
                              href={logisticsDirectoryCompanyPath(company.id)}
                              className={rowLink}
                            >
                              {c.queue.openCompany}
                              <span className="sr-only"> {company.legalName}</span>
                            </Link>
                          </TableCell>
                        </TableRow>
                      ))}
                    </Table>
                  )}
                  <Pager
                    page={pages.companies}
                    pageSize={VERIFICATION_PAGE_SIZE}
                    shown={result.queue.companies.items.length}
                    total={result.queue.companies.total}
                    href={(n) =>
                      `${withParams(paths.logisticsVerification, current, { empresas: n > 1 ? n : undefined })}#empresas`
                    }
                  />
                </div>
              )}
            </PageSection>
          </div>

          {result.approvals.total > 0 && (
            <div id="solas" className="scroll-mt-24">
              <PageSection
                title={csfCheckCopy.approvals.title}
                description={csfCheckCopy.approvals.count(result.approvals.total)}
              >
                <div className="space-y-2">
                  {result.approvals.items.length > 0 && (
                    <AutomaticApprovalsTable items={result.approvals.items} />
                  )}
                  <Pager
                    page={approvalsPage}
                    pageSize={AUTOMATIC_APPROVALS_PAGE_SIZE}
                    shown={result.approvals.items.length}
                    total={result.approvals.total}
                    href={(n) =>
                      `${withParams(paths.logisticsVerification, current, { solas: n > 1 ? n : undefined })}#solas`
                    }
                  />
                </div>
              </PageSection>
            </div>
          )}
        </div>
      )}
    </>
  );
}
