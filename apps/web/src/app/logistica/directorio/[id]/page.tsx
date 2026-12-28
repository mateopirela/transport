import {
  DIRECTORY_FILE_PAGE_SIZE,
  companyTypeLabels,
  directoryCompliance,
  formatDate,
  logisticsDirectoryCopy,
  logisticsVerificationCopy,
  parseDirectoryFilePages,
  parseVerificationFileParams,
  unitTypeLabels,
  uuidField,
  vehicleKindLabels,
  type UnitType,
  type VehicleKind,
} from '@transport/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { BackLink } from '@/components/page-section';
import { Pager } from '@/components/pager';
import { KpiGrid, KpiTile } from '@/components/ui/kpi-tile';
import { Notice } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { Pill } from '@/components/ui/pill';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import { StatusBadge } from '@/components/verification';
import { ClientAdministrationPanel } from '@/components/client/administration-panel';
import { CarrierStanding } from '@/components/logistics/carrier-standing';
import { CompanyVerification } from '@/components/logistics/company-verification';
import { canVerifyDirectory, canViewDirectory } from '@/lib/logistics/access';
import { logisticsContext } from '@/lib/logistics/context';
import {
  getDirectoryProfile,
  listDirectoryDocuments,
  listDirectoryUnits,
} from '@/lib/logistics/directory';
import { getHoldPolicy, listPublishingHolds } from '@/lib/logistics/publishing-holds';
import { getVerificationCompany, getVerificationDocumentsPage } from '@/lib/logistics/verification';
import { withParams } from '@/lib/pagination';
import { getCarrierRatings, listTripRatings } from '@/lib/ratings/queries';
import { holdPolicyPath, logisticsDirectoryCompanyPath, paths } from '@/lib/routing';

const c = logisticsDirectoryCopy;
const p = c.profile;

export const metadata: Metadata = { title: c.title };

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-0.5">
      <dt className="text-label text-text-dim">{label}</dt>
      <dd className="text-subhead break-words text-text">{children}</dd>
    </div>
  );
}

/**
 * The file of a client or a carrier (L8): its data, its numbers, its usual
 * routes, its fleet and the state of its documents, without the files. It
 * reads one RPC that checks the caller in Postgres and audits the consult.
 */
export default async function LogisticsDirectoryCompanyPage({
  params,
  searchParams,
}: PageProps<'/logistica/directorio/[id]'>) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const companyId = uuidField.safeParse(id);
  if (!companyId.success) notFound();
  const { supabase, access } = await logisticsContext(
    logisticsDirectoryCompanyPath(companyId.data),
    ['directory'],
  );
  // The file needs `directory.view`; the verification of the company, `directory.verify`
  // (L9). Each one is an RPC that checks its own permission in Postgres.
  const canView = canViewDirectory(access);
  const pages = parseDirectoryFilePages(query);
  // The documents of the review come a page at a time too (M2b); a link from the queue
  // names the document (`doc`) and the database finds its page.
  const reviewParams = parseVerificationFileParams(query);
  const canVerify = canVerifyDirectory(access);
  const [profile, verification] = await Promise.all([
    canView ? getDirectoryProfile(supabase, companyId.data) : null,
    canVerify ? getVerificationCompany(supabase, companyId.data) : null,
  ]);
  // After the file, not beside it: the file writes its audit row on every call and the page
  // writes one per 10 minutes, so side by side a single visit could leave two.
  const reviewDocuments = canVerify
    ? await getVerificationDocumentsPage(supabase, companyId.data, reviewParams)
    : null;
  const filePath = logisticsDirectoryCompanyPath(companyId.data);
  const reviewHref = (current: Record<string, string | undefined>) => (n: number) =>
    `${withParams(filePath, current, { revision: n > 1 ? n : undefined, doc: undefined })}#revision`;
  if (!profile) {
    // An employee who only verifies sees the company through its verification.
    if (!verification || !reviewDocuments) notFound();
    const [ratings, holds, holdPolicy] =
      verification.company.type === 'carrier'
        ? await Promise.all([
            getCarrierRatings(supabase, [companyId.data]),
            listPublishingHolds(supabase, companyId.data),
            getHoldPolicy(supabase),
          ])
        : [null, null, null];
    return (
      <>
        <BackLink href={paths.logisticsVerification}>
          {logisticsVerificationCopy.nav.verification}
        </BackLink>
        <PageHeader
          title={verification.company.legalName}
          description={`${companyTypeLabels[verification.company.type]} · ${verification.company.rfc}`}
          status={<StatusBadge state={verification.company.status} kind="verification" />}
        />
        <p className="-mt-4 mb-6 text-footnote text-text-dim">{p.audited}</p>
        <CompanyVerification
          file={verification}
          documents={reviewDocuments}
          targetId={reviewParams.documentId}
          targetMissing={reviewParams.documentId !== null && !reviewDocuments.targetFound}
          pageHref={reviewHref({})}
        />
        {ratings && holds && (
          // N7: this employee sees the stars and the pause, not the comments (`directory.view`).
          <div className="mt-6">
            <CarrierStanding
              companyId={companyId.data}
              summary={ratings.get(companyId.data) ?? null}
              ratings={null}
              page={1}
              pageHref={() => filePath}
              holds={holds}
              canHold={canVerify}
              policy={holdPolicy}
              policyHref={null}
            />
          </div>
        )}
      </>
    );
  }
  const { company, stats } = profile;
  // The fleet and the documents come a page at a time; the page is in the URL.
  const [fleet, documents, standing] = await Promise.all([
    company.type === 'carrier'
      ? listDirectoryUnits(supabase, company.id, pages.fleet)
      : { items: [], total: 0 },
    listDirectoryDocuments(supabase, company.id, pages.documents),
    // N7: the clients' ratings and the publishing pause, only of a carrier.
    company.type === 'carrier'
      ? Promise.all([
          getCarrierRatings(supabase, [company.id]),
          listTripRatings(supabase, { carrierId: company.id }, pages.ratings),
          listPublishingHolds(supabase, company.id),
          getHoldPolicy(supabase),
        ])
      : null,
  ]);
  const current = {
    unidades: pages.fleet > 1 ? String(pages.fleet) : undefined,
    documentos: pages.documents > 1 ? String(pages.documents) : undefined,
    evaluaciones: pages.ratings > 1 ? String(pages.ratings) : undefined,
    // The page of the review documents the reviewer is on (also when `doc` chose it).
    revision:
      reviewDocuments && reviewDocuments.page > 1 ? String(reviewDocuments.page) : undefined,
  };
  const isCarrier = company.type === 'carrier';
  const compliance = directoryCompliance(stats);
  const taxpayer = company.taxpayerType
    ? (p.taxpayerTypes[company.taxpayerType as keyof typeof p.taxpayerTypes] ?? null)
    : null;

  return (
    <>
      <BackLink href={paths.logisticsDirectory}>{p.back}</BackLink>
      <PageHeader
        title={company.legalName}
        description={`${companyTypeLabels[company.type]} · ${company.rfc}`}
        status={<StatusBadge state={company.status} kind="verification" />}
      />
      <p className="-mt-4 mb-6 text-footnote text-text-dim">{p.audited}</p>

      <div className="space-y-6">
        <KpiGrid>
          <KpiTile
            label={p.kpis.trips}
            value={stats.tripsTotal}
            hint={p.kpis.tripsHint(stats.tripsCompleted, stats.tripsCancelled)}
          />
          <KpiTile label={p.kpis.routes} value={stats.routesCount} />
          <KpiTile
            label={p.kpis.incidents}
            value={stats.incidentsTotal}
            hint={p.kpis.incidentsHint(stats.incidentsOpen)}
            attention={stats.incidentsOpen > 0}
          />
          <KpiTile
            label={p.kpis.lastTrip}
            value={stats.lastTripAt ? formatDate(stats.lastTripAt) : p.kpis.noTrips}
          />
        </KpiGrid>

        {stats.billedCents !== null && stats.pendingCents !== null && (
          <KpiGrid>
            <KpiTile
              label={isCarrier ? p.kpis.billedCarrier : p.kpis.billedClient}
              cents={stats.billedCents}
              hint={p.kpis.moneyOnlyPrincipal}
            />
            <KpiTile
              label={isCarrier ? p.kpis.pendingCarrier : p.kpis.pendingClient}
              cents={stats.pendingCents}
              hint={p.kpis.moneyOnlyPrincipal}
            />
          </KpiGrid>
        )}

        {standing && (
          <CarrierStanding
            companyId={company.id}
            summary={standing[0].get(company.id) ?? null}
            ratings={standing[1]}
            page={pages.ratings}
            pageHref={(n) =>
              `${withParams(filePath, current, { evaluaciones: n > 1 ? n : undefined })}#evaluaciones`
            }
            holds={standing[2]}
            canHold={canVerify}
            policy={standing[3]}
            policyHref={access.principal ? holdPolicyPath : null}
          />
        )}

        <Panel title={p.company}>
          <dl className="grid gap-x-8 gap-y-4 p-5 sm:grid-cols-2">
            <Fact label={p.fields.rfc}>{company.rfc}</Fact>
            {taxpayer && <Fact label={p.fields.taxpayer}>{taxpayer}</Fact>}
            {company.isOwnerOperator && <Fact label={p.fields.ownerOperator}>✓</Fact>}
            {company.legalRepresentativeName && (
              <Fact label={p.fields.representative}>{company.legalRepresentativeName}</Fact>
            )}
            {company.contactName && <Fact label={p.fields.contact}>{company.contactName}</Fact>}
            {company.contactEmail && <Fact label={p.fields.email}>{company.contactEmail}</Fact>}
            {company.contactPhone && <Fact label={p.fields.phone}>{company.contactPhone}</Fact>}
            {company.address && <Fact label={p.fields.address}>{company.address}</Fact>}
            {company.createdAt && (
              <Fact label={p.fields.since}>{formatDate(company.createdAt)}</Fact>
            )}
          </dl>
        </Panel>

        <Panel title={p.routes}>
          {profile.routes.length === 0 ? (
            <p className="p-5 text-subhead text-text-dim">{p.routesEmpty}</p>
          ) : (
            <ul className="divide-y divide-separator">
              {profile.routes.map((route) => (
                <li
                  key={`${route.origin}-${route.destination}`}
                  className="flex items-center justify-between gap-4 px-5 py-3 text-subhead"
                >
                  <span className="min-w-0 truncate font-semibold text-text">
                    {route.origin} → {route.destination}
                  </span>
                  <span className="shrink-0 text-text-dim tabular-nums">
                    {p.routeTrips(route.trips)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        {isCarrier && (
          <div id="unidades" className="scroll-mt-24">
            <Panel title={p.fleet}>
              {fleet.total === 0 ? (
                <p className="p-5 text-subhead text-text-dim">{p.fleetEmpty}</p>
              ) : fleet.items.length === 0 ? null : (
                <Table
                  cards
                  className="border-0"
                  headers={[
                    p.fleetColumns.plate,
                    p.fleetColumns.unit,
                    { label: p.fleetColumns.capacity, align: 'right' },
                    p.fleetColumns.availability,
                    p.fleetColumns.documents,
                  ]}
                >
                  {fleet.items.map((unit) => (
                    <TableRow key={unit.id}>
                      <TableCell primary>
                        {unit.plate}
                        {unit.fleetNumber && (
                          <span className="ml-2 text-footnote font-normal text-text-dim">
                            {unit.fleetNumber}
                          </span>
                        )}
                      </TableCell>
                      <TableCell label={p.fleetColumns.unit}>
                        {[
                          unit.unitType ? unitTypeLabels[unit.unitType as UnitType] : null,
                          unit.kind ? vehicleKindLabels[unit.kind as VehicleKind] : null,
                        ]
                          .filter(Boolean)
                          .join(' · ') || c.none}
                      </TableCell>
                      <TableCell label={p.fleetColumns.capacity} numeric>
                        {unit.capacityKg ? `${unit.capacityKg.toLocaleString('es-MX')} kg` : c.none}
                      </TableCell>
                      <TableCell label={p.fleetColumns.availability}>
                        {unit.availableCity
                          ? p.available(unit.availableCity, unit.availableState)
                          : p.notAvailable}
                      </TableCell>
                      <TableCell label={p.fleetColumns.documents}>
                        {unit.missingDocuments > 0 ? (
                          <Pill tone="pending">{p.unitDocsMissing(unit.missingDocuments)}</Pill>
                        ) : (
                          p.unitDocsOk
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </Table>
              )}
              {fleet.total > 0 && (
                <div className="border-t p-3 empty:hidden">
                  <Pager
                    page={pages.fleet}
                    pageSize={DIRECTORY_FILE_PAGE_SIZE}
                    shown={fleet.items.length}
                    total={fleet.total}
                    href={(n) =>
                      `${withParams(filePath, current, { unidades: n > 1 ? n : undefined })}#unidades`
                    }
                  />
                </div>
              )}
            </Panel>
          </div>
        )}

        <div id="documentos" className="scroll-mt-24">
          <Panel title={p.compliance}>
            <div className="space-y-4 p-5">
              <p className="text-subhead text-text">
                {compliance
                  ? `${compliance.percent} % · ${p.complianceLine(compliance.met, compliance.required)}`
                  : p.noRequirements}
              </p>
              {profile.missingDocuments.length > 0 && (
                <p className="text-subhead text-text-dim">
                  {p.missing}: {profile.missingDocuments.join(', ')}.
                </p>
              )}
              {stats.documentsExpired > 0 && (
                <Notice tone="attention">{p.expiredNotice(stats.documentsExpired)}</Notice>
              )}
            </div>
            {documents.total === 0 ? (
              <p className="border-t px-5 py-4 text-subhead text-text-dim">{p.documentsEmpty}</p>
            ) : documents.items.length === 0 ? null : (
              <Table
                cards
                className="border-0 border-t"
                headers={[
                  p.documentColumns.document,
                  p.documentColumns.owner,
                  p.documentColumns.status,
                  p.documentColumns.expires,
                ]}
              >
                {documents.items.map((doc) => (
                  <TableRow key={doc.id}>
                    <TableCell primary>{doc.requirement}</TableCell>
                    <TableCell label={p.documentColumns.owner}>
                      {p.owners[doc.ownerType]}
                      {doc.ownerLabel ? ` · ${doc.ownerLabel}` : ''}
                    </TableCell>
                    <TableCell label={p.documentColumns.status}>
                      {doc.expired ? (
                        <Pill tone="problem">{p.expired}</Pill>
                      ) : (
                        <StatusBadge state={doc.status} kind="verification" />
                      )}
                    </TableCell>
                    <TableCell
                      label={p.documentColumns.expires}
                      className="whitespace-nowrap tabular-nums"
                    >
                      {doc.expiresAt ? formatDate(doc.expiresAt) : c.none}
                    </TableCell>
                  </TableRow>
                ))}
              </Table>
            )}
            {documents.total > 0 && (
              <div className="border-t p-3 empty:hidden">
                <Pager
                  page={pages.documents}
                  pageSize={DIRECTORY_FILE_PAGE_SIZE}
                  shown={documents.items.length}
                  total={documents.total}
                  href={(n) =>
                    `${withParams(filePath, current, { documentos: n > 1 ? n : undefined })}#documentos`
                  }
                />
              </div>
            )}
            <p className="border-t px-5 py-3 text-footnote text-text-dim">{p.filesNote}</p>
          </Panel>
        </div>

        {verification && reviewDocuments && (
          <CompanyVerification
            file={verification}
            documents={reviewDocuments}
            targetId={reviewParams.documentId}
            targetMissing={reviewParams.documentId !== null && !reviewDocuments.targetFound}
            pageHref={reviewHref(current)}
          />
        )}

        {/* N9: only the principal of Logística; no permission of an employee opens it. */}
        {access.principal && company.type === 'shipper' && (
          <ClientAdministrationPanel supabase={supabase} company={company} />
        )}
      </div>
    </>
  );
}
