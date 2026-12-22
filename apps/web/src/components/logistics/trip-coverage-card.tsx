import { formatDate, formatDateTime, formatMoney, logisticsTripsCopy } from '@transport/shared';

import { PageSection } from '@/components/page-section';
import { buttonVariants } from '@/components/ui/button';
import { ValueRow } from '@/components/ui/cell';
import { Group } from '@/components/ui/group';
import { Pill } from '@/components/ui/pill';
import type { TripCoverage } from '@/lib/logistics/trips';
import { logisticsDocumentFileHref, logisticsTripFileHref } from '@/lib/routing';

import { ConfirmCoverageForm } from './confirm-coverage-form';

const c = logisticsTripsCopy.coverage;

/**
 * "Seguro de la mercancía" of a trip for Logística (N2): the policy in force,
 * the declared value and what the client asked of the insurance, and the
 * confirmation the departure waits for. Postgres decides who confirms.
 */
export function TripCoverageCard({
  tripId,
  coverage,
  policyPath,
}: {
  tripId: string;
  coverage: TripCoverage;
  /** The file of the policy of the trip, when it is that one. */
  policyPath: string | null;
}) {
  const { document_id: documentId, document_date: date, confirmed_at: confirmedAt } = coverage;
  const fileHref =
    coverage.document_source === 'trip'
      ? policyPath && logisticsTripFileHref('documentos', policyPath)
      : documentId && coverage.can_confirm
        ? logisticsDocumentFileHref(documentId)
        : null;
  return (
    <PageSection
      title={c.title}
      description={coverage.confirmation_required ? c.description : c.notRequired}
    >
      <Group>
        <ValueRow label={c.declaredValue}>
          {coverage.declared_value_cents === null
            ? c.noDeclaredValue
            : formatMoney(coverage.declared_value_cents)}
        </ValueRow>
        {coverage.insurance_requirements && (
          <ValueRow label={c.requirements}>
            <span className="wrap-anywhere whitespace-pre-wrap">
              {coverage.insurance_requirements}
            </span>
          </ValueRow>
        )}
        <ValueRow label={c.policy}>
          {documentId === null || date === null
            ? c.noPolicy
            : coverage.document_source === 'trip'
              ? c.tripPolicy(formatDateTime(date))
              : c.annualPolicy(formatDate(date))}
        </ValueRow>
        {coverage.confirmation_required && (
          <ValueRow label={logisticsTripsCopy.columns.status}>
            <Pill tone={confirmedAt ? 'done' : 'pending'} role="status">
              {confirmedAt ? c.confirmed : c.pending}
            </Pill>
          </ValueRow>
        )}
      </Group>
      {confirmedAt && (
        <p className="text-footnote text-text-dim">
          {c.confirmedBy(coverage.confirmed_by_name, formatDateTime(confirmedAt))}
        </p>
      )}
      <div className="flex flex-wrap items-start gap-3">
        {fileHref && (
          <a
            href={fileHref}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ variant: 'secondary' })}
          >
            {c.openPolicy}
          </a>
        )}
        {!confirmedAt && documentId && coverage.can_confirm && (
          <ConfirmCoverageForm tripId={tripId} documentId={documentId} />
        )}
      </div>
    </PageSection>
  );
}
