import {
  adminCopy,
  adminPanelCopy,
  authCopy,
  companyAddressCopy,
  companyDecisions,
  companyFiscalFieldLabels,
  companyTypeLabels,
  csfQrCopy,
  csfQrState,
  documentOwnerTypeLabels,
  documentQrKind,
  fiscalAddressLine,
  formatDateTime,
  freightCopy,
  ineQrCopy,
  ineQrState,
  OPERATOR_ID_REQUIREMENT,
  progressSummary,
  rfcReviewCopy,
  rfcReviewIssue,
  SELFIE_REQUIREMENT,
  taxpayerTypeChange,
  toMexicoCityDate,
  userRoleLabels,
  uuidField,
  type CompanyFiscalColumn,
} from '@transport/shared';
import { ExternalLink } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { DocumentSignals } from '@/components/admin/document-signals';
import { IdentityCompare, type IdentityDocument } from '@/components/admin/identity-compare';
import { SatListingAlerts, SatListings } from '@/components/admin/sat-listings';
import { TaxpayerTypeForm } from '@/components/admin/taxpayer-type-form';
import { ClientAdministrationPanel } from '@/components/client/administration-panel';
import { CompanyCommissionForm, CompanyTermsForm } from '@/components/freight/admin-freight-forms';
import { BackLink, PageSection, textLink } from '@/components/page-section';
import { ValueRow } from '@/components/ui/cell';
import { DetailLayout, DetailRail, RailSection } from '@/components/ui/detail-layout';
import { Group } from '@/components/ui/group';
import { Notice } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import { groupRow } from '@/components/ui/variants';
import { RequirementList, StatusBadge } from '@/components/verification';
import { CompanyReviewForm, DocumentReviewForm } from '@/components/verification-forms';
import { adminDocumentFilePath, paths } from '@/lib/routing';
import { requireAccess } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import type { WebDocument } from '@/lib/verification/document';
import { loadCompanyVerification } from '@/lib/verification/queries';

const c = adminCopy.company;
const d = adminCopy.document;
const e = adminPanelCopy.companyDetail;

export const metadata: Metadata = { title: adminCopy.queue.title };

/**
 * File link, the QR links and, while pending, the signals of an INE or a
 * constancia (X1) and the review form; anchored for links from the queue.
 */
function DocumentControls({
  document,
  requirementCode,
  requiresExpiry,
  companyRfc,
}: {
  document: WebDocument;
  requirementCode: string | null;
  requiresExpiry: boolean;
  companyRfc: string;
}) {
  // D16-E4 and X1: the page the QR of an INE or a constancia opens, checked
  // again before it is a link.
  const ineQr = ineQrState(requirementCode, document.ine_qr_url);
  const csfQr = csfQrState(requirementCode, document.csf_qr_url);
  const qrKind = documentQrKind(requirementCode);
  const link = `inline-flex items-center gap-1 text-subhead ${textLink}`;
  return (
    <div id={`doc-${document.id}`} className="scroll-mt-32 space-y-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <a
          href={adminDocumentFilePath(document.id)}
          target="_blank"
          rel="noopener noreferrer"
          className={link}
        >
          {d.view}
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
      {document.status === 'pending_review' && qrKind && (
        <DocumentSignals
          // A replacement of the document starts with nothing typed.
          key={document.id}
          kind={qrKind}
          companyRfc={companyRfc}
          qrUrl={csfQr.state === 'scanned' ? csfQr.url : null}
        />
      )}
      {document.status === 'pending_review' && (
        <DocumentReviewForm
          documentId={document.id}
          requiresExpiry={requiresExpiry}
          expiresOn={document.expires_at ? toMexicoCityDate(document.expires_at) : undefined}
        />
      )}
    </div>
  );
}

/**
 * Admin view of one company in two columns (docs/plan-fulmis.md §1.5): its
 * documents (company, units, operators), each reviewed from a confirmation,
 * its data, subscription and freight terms on the left; on the right the
 * rail with its state, how many required documents are approved and the
 * decision, which asks first too.
 */
export default async function AdminCompanyPage({ params }: PageProps<'/admin/empresas/[id]'>) {
  const { id } = await params;
  await requireAccess(paths.admin);
  if (!uuidField.safeParse(id).success) notFound();
  const supabase = await createClient();
  if (!supabase) notFound();
  const [verification, members, missingFields, satLists] = await Promise.all([
    loadCompanyVerification(supabase, id),
    supabase.from('profiles').select('id, full_name, role').eq('company_id', id),
    supabase.rpc('company_missing_fields', { p_company_id: id }),
    // D58: whether the RFC is on a public list of the SAT.
    supabase.rpc('admin_company_sat_listings', { p_company_id: id }),
  ]);
  if (!verification) notFound();
  if (satLists.error) throw new Error(`Could not load the SAT lists: ${satLists.error.message}`);
  // Commission override (I3): only carriers have it. It is not a column
  // clients read: admins get it by RPC.
  const isCarrier = verification.company.type === 'carrier';
  const commission = isCarrier
    ? await supabase.rpc('admin_company_commission_bps', { p_company_id: id })
    : null;
  if (commission?.error) throw new Error(`Could not load commission: ${commission.error.message}`);
  if (members.error) throw new Error(`Could not load members: ${members.error.message}`);
  const missingFiscal = (missingFields.data ?? [])
    .map((column) => companyFiscalFieldLabels[column as CompanyFiscalColumn] ?? column)
    .join(', ');
  const { company, owners, unlisted, catalog } = verification;
  const [companyOwner, ...fleet] = owners;
  // D44: each operator's selfie and official id side by side; images only
  // render as images, so the file type of those documents is read too.
  const identityIds = fleet.flatMap((owner) =>
    owner.ownerType === 'operator'
      ? owner.progress.flatMap(({ requirement, document }) =>
          document &&
          (requirement.code === SELFIE_REQUIREMENT || requirement.code === OPERATOR_ID_REQUIREMENT)
            ? [document.id]
            : [],
        )
      : [],
  );
  const mimeTypes = new Map<string, string | null>();
  if (identityIds.length > 0) {
    const { data, error } = await supabase
      .from('documents')
      .select('id, mime_type')
      .in('id', identityIds);
    if (error) throw new Error(`Could not load identity documents: ${error.message}`);
    for (const row of data) mimeTypes.set(row.id, row.mime_type);
  }
  const identityOf = (progress: (typeof owners)[number]['progress'], code: string) => {
    const document = progress.find((item) => item.requirement.code === code)?.document;
    return document
      ? ({
          id: document.id,
          mimeType: mimeTypes.get(document.id) ?? null,
        } satisfies IdentityDocument)
      : null;
  };
  // D58-E1: any RFC is accepted at registration; the team reviews this one.
  const rfcIssue = rfcReviewIssue(company.rfc, company.taxpayer_type);
  // X4: the admin corrects a wrongly chosen person type; the dialog says
  // which documents the other type adds and removes.
  const otherType = company.taxpayer_type === 'moral' ? 'fisica' : 'moral';
  const typeChange = taxpayerTypeChange(catalog, company, otherType);
  const typeLabel = (type: typeof otherType) =>
    type === 'moral' ? authCopy.fields.personTypeMoral : authCopy.fields.personTypeFisica;
  const summary = companyOwner ? progressSummary(companyOwner.progress) : null;
  const missing = summary ? summary.required - summary.approved : 0;
  const address = fiscalAddressLine(company) || '—';
  const contact =
    [company.contact_name, company.contact_email, company.contact_phone]
      .filter(Boolean)
      .join(' · ') || '—';

  const rail = (
    <DetailRail>
      {summary && (
        <RailSection label={e.progressHint}>
          <p className="text-numeral text-text tabular-nums">
            {e.progress(summary.approved, summary.required)}
          </p>
          <p className="text-footnote text-text-dim">{c.missingDocuments(missing)}</p>
        </RailSection>
      )}
      <RailSection label={adminCopy.companyActions.title}>
        {missingFiscal && <Notice tone="error">{c.missingFiscal(missingFiscal)}</Notice>}
        <CompanyReviewForm companyId={company.id} decisions={companyDecisions(company.status)} />
        <p className="text-footnote text-text-dim">{adminCopy.companyActions.approveHint}</p>
      </RailSection>
    </DetailRail>
  );

  return (
    <>
      <BackLink href={paths.adminQueue}>{c.back}</BackLink>
      <PageHeader
        eyebrow={companyTypeLabels[company.type]}
        title={company.legal_name}
        status={<StatusBadge state={company.status} kind="verification" />}
        description={company.rfc}
      />

      <DetailLayout rail={rail}>
        {rfcIssue && (
          <Notice tone="attention">
            {rfcIssue === 'personType'
              ? rfcReviewCopy.issues.personType(company.taxpayer_type)
              : rfcReviewCopy.issues[rfcIssue]}
          </Notice>
        )}
        <SatListingAlerts rows={satLists.data} />
        {owners.map((owner) => (
          <PageSection
            key={owner.ownerId}
            title={
              owner === companyOwner
                ? c.companyDocuments
                : `${documentOwnerTypeLabels[owner.ownerType]}: ${owner.label}`
            }
          >
            {owner.ownerType === 'operator' &&
              owner.progress.some((item) => item.requirement.code === SELFIE_REQUIREMENT) && (
                <IdentityCompare
                  name={owner.label}
                  selfie={identityOf(owner.progress, SELFIE_REQUIREMENT)}
                  officialId={identityOf(owner.progress, OPERATOR_ID_REQUIREMENT)}
                />
              )}
            <RequirementList
              progress={owner.progress}
              action={({ requirement, document }) =>
                document && (
                  <DocumentControls
                    document={document}
                    requirementCode={requirement.code}
                    requiresExpiry={requirement.requires_expiry}
                    companyRfc={company.rfc}
                  />
                )
              }
            />
          </PageSection>
        ))}
        {unlisted.length > 0 && (
          <PageSection title={c.unlisted} description={c.unlistedHint}>
            <ul className="border bg-cell">
              {unlisted.map((item) => (
                <li key={item.document.id} className={`${groupRow} space-y-3 px-4 py-4`}>
                  <p className="text-headline text-text">
                    {item.requirementName}
                    <span className="ml-2 text-subhead font-normal text-text-dim">
                      {documentOwnerTypeLabels[item.ownerType]}: {item.ownerLabel}
                    </span>
                  </p>
                  <DocumentControls
                    document={item.document}
                    requirementCode={item.requirementCode}
                    requiresExpiry={item.requiresExpiry}
                    companyRfc={company.rfc}
                  />
                </li>
              ))}
            </ul>
          </PageSection>
        )}
        {company.type === 'carrier' &&
          (!fleet.some((o) => o.ownerType === 'vehicle') ||
            !fleet.some((o) => o.ownerType === 'operator')) && (
            <div className="space-y-1 text-subhead text-text-dim">
              {!fleet.some((o) => o.ownerType === 'vehicle') && <p>{c.noVehicles}</p>}
              {!fleet.some((o) => o.ownerType === 'operator') && <p>{c.noOperators}</p>}
            </div>
          )}

        <Group
          label={c.data}
          footer={
            <Link href={`${paths.adminAudit}?empresa=${company.id}`} className={textLink}>
              {c.audit}
            </Link>
          }
        >
          {company.status_reason && (
            <ValueRow label={c.statusReason}>{company.status_reason}</ValueRow>
          )}
          <ValueRow label={adminCopy.columns.rfc}>
            {company.rfc}
            <span className="ml-2 text-text-dim">({typeLabel(company.taxpayer_type)})</span>
            {company.is_owner_operator && (
              <span className="ml-2 text-text-dim">({c.ownerOperator})</span>
            )}
            {!company.archived_at && (
              <TaxpayerTypeForm
                companyId={company.id}
                to={otherType}
                toLabel={typeLabel(otherType)}
                added={typeChange.added}
                removed={typeChange.removed}
                needsRepresentative={typeChange.needsRepresentative}
              />
            )}
          </ValueRow>
          <ValueRow label={c.fiscalAddress}>
            <span className="wrap-anywhere">{address}</span>
          </ValueRow>
          <ValueRow label={companyAddressCopy.label}>
            <span className="wrap-anywhere">{company.address ?? companyAddressCopy.missing}</span>
          </ValueRow>
          <ValueRow label={c.legalRepresentative}>
            {company.legal_representative_name ?? '—'}
          </ValueRow>
          <ValueRow label={c.contact}>
            {/* An email has no spaces: let it break anywhere rather than be clipped. */}
            <span className="wrap-anywhere">{contact}</span>
          </ValueRow>
          <ValueRow label={c.createdAt}>{formatDateTime(company.created_at)}</ValueRow>
          <ValueRow label={c.members}>
            <ul>
              {(members.data ?? []).map((m) => (
                <li key={m.id}>
                  {m.full_name ?? '—'}{' '}
                  <span className="text-text-dim">({userRoleLabels[m.role]})</span>
                </li>
              ))}
            </ul>
          </ValueRow>
        </Group>

        {company.type === 'shipper' && !company.archived_at && (
          <ClientAdministrationPanel
            supabase={supabase}
            company={{ id: company.id, legalName: company.legal_name }}
          />
        )}

        <SatListings rows={satLists.data} />

        {/* The freight ledger (I3): the shipper's terms, the carrier's commission. */}
        <Group
          label={freightCopy.admin.title}
          footer={
            <Link href={paths.adminFreight} className={textLink}>
              {freightCopy.admin.title}
            </Link>
          }
        >
          <div className="px-4 py-4">
            {company.type === 'shipper' ? (
              <CompanyTermsForm companyId={company.id} termsDays={company.payment_terms_days} />
            ) : (
              <CompanyCommissionForm
                companyId={company.id}
                commissionBps={commission?.data ?? null}
              />
            )}
          </div>
        </Group>
      </DetailLayout>
    </>
  );
}
