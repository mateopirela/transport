import {
  adminPanelCopy,
  brokeredAdminStage,
  brokeredCopy,
  brokeredMarginCents,
  cargoTypeLabels,
  formatDateTime,
  formatMoney,
  isUrgentQuotePending,
  loadCorrectionsCopy,
  loadMatchingCopy,
  loadsCopy,
  loadUnitFacts,
  logisticsMarginCopy,
  offerStatusLabels,
  specialRequirementLabels,
  uiCopy,
  unitTypeLabels,
  waveWWebCopy,
} from '@transport/shared';
import Link from 'next/link';

import { OfferResponseForm, QuoteForm } from '@/components/brokered/admin-brokered-forms';
import { LoadCorrections } from '@/components/brokered/load-corrections';
import { Notice } from '@/components/ui/notice';
import { MarginDecisionForm } from '@/components/logistics/margin-forms';
import { BrokeredStagePill } from '@/components/brokered/brokered-stage-pill';
import { BackLink, PageSection, textLink } from '@/components/page-section';
import { TripStatusBadge } from '@/components/trips/trip-status-badge';
import { ValueRow } from '@/components/ui/cell';
import { DetailLayout, DetailRail, RailSection } from '@/components/ui/detail-layout';
import { Empty } from '@/components/ui/empty';
import { Group } from '@/components/ui/group';
import { Money } from '@/components/ui/money';
import { PageHeader } from '@/components/ui/page-header';
import { Pill } from '@/components/ui/pill';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import type {
  AdminBrokeredLoad,
  BrokeredLoadDetails,
  LoadCorrection,
  LoadReach,
} from '@/lib/brokered/queries';
import type { LoadPrivateDetails } from '@/lib/loads/form';
import type { LoadMarginApproval } from '@/lib/logistics/margin';
import { offerStatusTone } from '@/lib/status-tones';

/**
 * What the detail reads of a load. The admin's (getBrokeredDetails, from the
 * tables) and Logística's (getLogisticsLoadDetails, from RPCs) both fit it.
 */
export interface LoadDetailsView {
  /** What the client wrote for Logística only (N2) comes from its RPC: the admin's read lacks it. */
  load: BrokeredLoadDetails['load'] & Partial<LoadPrivateDetails>;
  offers: Pick<
    BrokeredLoadDetails['offers'][number],
    | 'id'
    | 'side'
    | 'amount_cents'
    | 'conditions'
    | 'status'
    | 'created_at'
    | 'carrierName'
    | 'unitType'
  >[];
  trip: Pick<
    NonNullable<BrokeredLoadDetails['trip']>,
    'status' | 'carrierName' | 'delivered_at' | 'estimated_unload_end_at'
  > | null;
}

const c = brokeredCopy.admin;
const p = adminPanelCopy.brokered;
const w = waveWWebCopy.logistics;
const d = loadsCopy.detail;
const reachCopy = loadMatchingCopy.logistics;
const corr = loadCorrectionsCopy.logistics;
const mc = logisticsMarginCopy.offer;
const number = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 2 });

function Price({ cents }: { cents: number | null }) {
  return cents === null ? <>{adminPanelCopy.lists.noPrice}</> : <Money cents={cents} />;
}

/** An address with its city and state, unless it already names them. */
const place = (address: string, city: string, state: string) =>
  address.includes(city) ? address : `${address}, ${city}, ${state}`;

/** What is moved, where and when: what whoever quotes needs to know. */
function LoadFacts({ load, hasPrice }: { load: LoadDetailsView['load']; hasPrice: boolean }) {
  const money = (cents: number | null | undefined) =>
    cents === null || cents === undefined ? null : formatMoney(cents);
  const facts: [string, string | null | undefined][] = [
    [w.load.origin, place(load.origin_address, load.origin_city, load.origin_state)],
    [
      w.load.destination,
      place(load.destination_address, load.destination_city, load.destination_state),
    ],
    [
      c.pickup,
      d.window(formatDateTime(load.pickup_window_start), formatDateTime(load.pickup_window_end)),
    ],
    [
      w.load.delivery,
      d.window(
        formatDateTime(load.delivery_window_start),
        formatDateTime(load.delivery_window_end),
      ),
    ],
    [d.cargoType, cargoTypeLabels[load.cargo_type]],
    [d.cargo, load.description],
    [d.weight, d.weightValue(number.format(load.weight_kg))],
    [d.volume, load.volume_m3 === null ? null : d.volumeValue(number.format(load.volume_m3))],
    ...loadUnitFacts(load),
    [
      d.requirements,
      load.special_requirements.length === 0
        ? d.noRequirements
        : load.special_requirements.map((r) => specialRequirementLabels[r]).join(', '),
    ],
    [d.requirementsText, load.requirements_text],
    [d.declaredValue, money(load.declared_value_cents)],
    [d.insuranceRequirements, load.insurance_requirements],
    [hasPrice ? d.tolls : d.tollsNoPrice, money(load.tolls_cents)],
    [d.managerNotes, load.manager_notes],
    [d.notes, load.notes],
  ];
  return (
    <PageSection title={w.load.title}>
      <Group>
        {facts
          .filter((fact): fact is [string, string] => Boolean(fact[1]))
          .map(([label, value]) => (
            <ValueRow key={label} label={label}>
              <span className="wrap-anywhere">{value}</span>
            </ValueRow>
          ))}
      </Group>
    </PageSection>
  );
}

/**
 * What Logística does with a carrier's pending offer (L5). Without a request
 * of approval, the answer buttons; with one waiting, the principal decides it
 * (decides) and an employee only reads that it waits; one the principal turned
 * down cannot be accepted again by the employee (counter or reject it), while
 * the principal, who needs no approval, still can.
 */
function OfferAnswer({
  loadId,
  offerId,
  approval,
  decides,
}: {
  loadId: string;
  offerId: string;
  approval: LoadMarginApproval | undefined;
  decides: boolean;
}) {
  if (approval?.status === 'pending') {
    return (
      <div className="space-y-1 text-right" data-testid={`margin-waiting-${offerId}`}>
        <Pill tone="pending">{mc.waitingPill}</Pill>
        <p className="ml-auto max-w-56 whitespace-normal text-footnote text-text-dim">
          {decides ? mc.see : mc.waitingBody}
        </p>
      </div>
    );
  }
  const denied = approval?.status === 'rejected';
  return (
    <div className="space-y-2">
      {denied && (
        <p
          className="ml-auto max-w-64 whitespace-normal text-footnote text-text-dim"
          data-testid="margin-denied"
        >
          {mc.rejectedBody(approval.note)}
        </p>
      )}
      <OfferResponseForm loadId={loadId} offerId={offerId} canAccept={!denied || decides} />
    </div>
  );
}

/**
 * One brokered load (I6, D39), for the admin and for Logística (W3), in two
 * columns (docs/plan-fulmis.md §1.5). On the left its prices (the client's,
 * and the carriers' rate, which only the carriers see), the carriers' offers,
 * answered in the name of Transport, its trip and its data; on the right the
 * rail with the stage, the margin once a carrier is contracted, and the facts.
 */
export function BrokeredLoadDetail({
  row,
  details,
  back,
  eyebrow,
  shipperHref,
  loadHref,
  readOnly = false,
  canRespond = !readOnly,
  approvals,
  offerMarks,
  showMargin = true,
  reach,
  corrections,
  notice,
  railActions,
}: {
  row: AdminBrokeredLoad;
  details: LoadDetailsView;
  back: { href: string; label: string };
  eyebrow: string;
  /** Screens only the admin opens: the client's company and the load with its trip. */
  shipperHref?: string;
  loadHref?: string;
  /** An employee reads the load but quotes and answers offers only through the principal (L4). */
  readOnly?: boolean;
  /**
   * Whether the viewer answers the carriers' offers: the principal, and an
   * employee with offers.respond (L5), who may not quote.
   */
  canRespond?: boolean;
  /**
   * The requests of approval of the load by offer (L5): an offer with one
   * waiting is answered by the principal's decision, not by accepting.
   */
  approvals?: ReadonlyMap<string, LoadMarginApproval>;
  /** What to say under the carrier of each offer, by offer id (its stars, N7). */
  offerMarks?: Readonly<Record<string, React.ReactNode>>;
  /** The margin is a figure of the platform: Logística shows it to the principal and to margin.view (§1.2). */
  showMargin?: boolean;
  /** How many carriers the load reaches (N3), said while it can still be published or is open. */
  reach: LoadReach | null;
  /** What the client changed after sending the load (N10). */
  corrections: readonly LoadCorrection[];
  /** What the top of the page says before anything else (the quote the client rejected, L4). */
  notice?: React.ReactNode;
  /** The destructive actions of the rail (cancel, L4). */
  railActions?: React.ReactNode;
}) {
  const stage = brokeredAdminStage(row.quote_status, row.load_status);
  const quotable =
    !readOnly && (stage === 'toQuote' || stage === 'waitingClient' || stage === 'published');
  const margin =
    showMargin && row.client_price_cents !== null && row.agreed_price_cents !== null
      ? brokeredMarginCents(row.client_price_cents, row.agreed_price_cents)
      : null;
  const { offers, trip } = details;
  const openReach =
    stage === 'toQuote' || stage === 'waitingClient' || stage === 'published' ? reach : null;
  const pendingApprovals = offers.flatMap((offer) => {
    const approval = approvals?.get(offer.id);
    return approval?.status === 'pending' && offer.status === 'pending'
      ? [{ approval, offer }]
      : [];
  });

  const rail = (
    <DetailRail>
      <RailSection label={p.stage}>
        <BrokeredStagePill stage={stage} />
      </RailSection>
      {margin !== null ? (
        <RailSection label={c.margin}>
          <Money cents={margin} size="numeral" className="block" data-testid="brokered-margin" />
        </RailSection>
      ) : (
        <RailSection label={p.clientPrice}>
          <span className="block text-numeral text-text tabular-nums">
            <Price cents={row.client_price_cents} />
          </span>
        </RailSection>
      )}
      <div>
        <ValueRow label={c.shipper}>
          {shipperHref ? (
            <Link href={shipperHref} className={textLink}>
              {row.shipper_name}
            </Link>
          ) : (
            row.shipper_name
          )}
        </ValueRow>
        <ValueRow label={c.target}>
          {row.target_price_cents === null ? (
            brokeredCopy.shipper.toQuote
          ) : (
            <Money cents={row.target_price_cents} />
          )}
        </ValueRow>
        <ValueRow label={p.clientPrice}>
          <Price cents={row.client_price_cents} />
        </ValueRow>
        <ValueRow label={p.carrierPrice}>
          <Price cents={row.carrier_price_cents} />
        </ValueRow>
        {row.agreed_price_cents !== null && (
          <ValueRow label={c.agreedPrice}>
            <Money cents={row.agreed_price_cents} />
          </ValueRow>
        )}
      </div>
      {openReach && (
        <RailSection label={reachCopy.title}>
          <div data-testid="load-reach">
            <p className="text-body text-text tabular-nums">
              {reachCopy.count(openReach.companies, openReach.carriers)}
            </p>
            {openReach.incomplete > 0 && (
              <p className="text-footnote text-text-dim">
                {reachCopy.incomplete(openReach.incomplete)}
              </p>
            )}
          </div>
        </RailSection>
      )}
      {loadHref && (
        <RailSection>
          <Link href={loadHref} className={textLink}>
            {c.loadDetail}
          </Link>
        </RailSection>
      )}
      {railActions && <RailSection>{railActions}</RailSection>}
    </DetailRail>
  );

  return (
    <>
      <BackLink href={back.href}>{back.label}</BackLink>
      <PageHeader
        eyebrow={eyebrow}
        title={`${row.origin_city} → ${row.destination_city}`}
        status={<BrokeredStagePill stage={stage} />}
        description={`${row.shipper_name} · ${c.pickup} ${formatDateTime(row.pickup_window_start)}`}
      />

      <DetailLayout rail={rail}>
        {row.urgent_requested_at !== null &&
          isUrgentQuotePending(
            row.quote_status,
            row.load_status,
            row.urgent_requested_at,
            row.pickup_window_end,
          ) && (
            <div data-testid="urgent-quote">
              <Notice tone="pending">
                <strong className="block font-semibold">{c.urgentQuoteTitle}</strong>
                <span className="block">
                  {c.urgentQuoteBody(formatDateTime(row.urgent_requested_at))}
                </span>
              </Notice>
            </div>
          )}
        {notice}
        {row.quote_status === 'requested' && row.reopened_at !== null && stage === 'toQuote' && (
          <div data-testid="load-reopened">
            <Notice tone="attention">
              <strong className="block font-semibold">{corr.reopenedTitle}</strong>
              <span className="block">{corr.reopenedBody}</span>
            </Notice>
          </div>
        )}
        {openReach?.companies === 0 && (
          <div data-testid="load-reaches-none">
            <Notice tone="attention">
              <strong className="block font-semibold">{reachCopy.noneTitle}</strong>
              <span className="block">{reachCopy.noneBody}</span>
            </Notice>
          </div>
        )}
        {trip && (
          <PageSection title={w.trip.title}>
            <Group data-testid="brokered-trip">
              <ValueRow label={c.columns.status}>
                <TripStatusBadge status={trip.status} />
              </ValueRow>
              <ValueRow label={w.trip.carrier}>{trip.carrierName}</ValueRow>
              {trip.delivered_at ? (
                <ValueRow label={w.trip.delivered}>{formatDateTime(trip.delivered_at)}</ValueRow>
              ) : (
                trip.estimated_unload_end_at && (
                  <ValueRow label={w.trip.estimatedEnd}>
                    {formatDateTime(trip.estimated_unload_end_at)}
                  </ValueRow>
                )
              )}
            </Group>
          </PageSection>
        )}

        {quotable && (
          <PageSection title={c.quoteTitle}>
            <div className="space-y-4 border bg-cell p-5" data-testid="brokered-quote">
              {details.load.tolls_cents ? (
                <Notice tone="info">{c.quoteTolls(formatMoney(details.load.tolls_cents))}</Notice>
              ) : null}
              <QuoteForm
                loadId={row.load_id}
                revision={row.revision}
                clientPriceCents={row.client_price_cents}
                carrierPriceCents={row.carrier_price_cents}
                clientApproved={row.quote_status === 'approved'}
              />
            </div>
          </PageSection>
        )}

        {!readOnly && pendingApprovals.length > 0 && (
          <PageSection title={mc.sectionTitle} description={mc.sectionHint}>
            <ul className="space-y-3" data-testid="margin-requests">
              {pendingApprovals.map(({ approval, offer }) => (
                <li
                  key={approval.id}
                  className="space-y-3 border bg-cell p-5"
                  data-testid={`margin-request-${offer.id}`}
                >
                  <p className="text-subhead text-text">
                    <span className="font-semibold">{offer.carrierName}</span>{' '}
                    <Money cents={offer.amount_cents} />
                    <span className="block text-footnote text-text-dim">
                      {mc.requestedBy(approval.requesterName)}
                      {approval.marginCents !== null && approval.minMarginCents !== null && (
                        <>
                          {' '}
                          {mc.shortfall(
                            formatMoney(approval.marginCents),
                            formatMoney(approval.minMarginCents),
                          )}
                        </>
                      )}
                    </span>
                  </p>
                  <MarginDecisionForm approvalId={approval.id} loadId={row.load_id} />
                </li>
              ))}
            </ul>
          </PageSection>
        )}

        <PageSection title={c.offersTitle}>
          {offers.length === 0 ? (
            <Empty title={c.noOffers} />
          ) : (
            <Table
              cards
              headers={[
                c.columns.carrier,
                c.columns.from,
                { label: c.columns.amount, align: 'right' },
                c.columns.created,
                c.columns.status,
                { label: uiCopy.actions, srOnly: true },
              ]}
            >
              {offers.map((offer) => (
                <TableRow key={offer.id} data-testid={`brokered-offer-${offer.id}`}>
                  <TableCell primary>
                    {/* One block, so the card of a phone keeps the unit under the name. */}
                    <span className="block">
                      <span className="block">{offer.carrierName}</span>
                      {offerMarks?.[offer.id]}
                      {offer.unitType && (
                        <span className="block text-footnote font-normal text-text-dim">
                          {w.offeredUnit}: {unitTypeLabels[offer.unitType]}
                        </span>
                      )}
                    </span>
                  </TableCell>
                  <TableCell label={c.columns.from}>{c.offerFrom[offer.side]}</TableCell>
                  <TableCell label={c.columns.amount} numeric>
                    <Money cents={offer.amount_cents} />
                    {/* The carrier's terms, read before answering (waiting time, extras). */}
                    {offer.conditions && (
                      <span className="mt-1 block max-w-56 text-footnote font-normal text-text-dim">
                        {c.conditions}: {offer.conditions}
                      </span>
                    )}
                  </TableCell>
                  <TableCell
                    label={c.columns.created}
                    className="whitespace-nowrap text-text-dim tabular-nums"
                  >
                    {formatDateTime(offer.created_at)}
                  </TableCell>
                  <TableCell label={c.columns.status}>
                    <Pill tone={offerStatusTone(offer.status)}>
                      {offerStatusLabels[offer.status]}
                    </Pill>
                  </TableCell>
                  <TableCell action>
                    {canRespond &&
                      stage === 'published' &&
                      offer.status === 'pending' &&
                      offer.side === 'carrier' && (
                        <OfferAnswer
                          loadId={row.load_id}
                          offerId={offer.id}
                          approval={approvals?.get(offer.id)}
                          decides={!readOnly}
                        />
                      )}
                  </TableCell>
                </TableRow>
              ))}
            </Table>
          )}
        </PageSection>

        <LoadCorrections corrections={corrections} />

        <LoadFacts load={details.load} hasPrice={row.target_price_cents !== null} />
      </DetailLayout>
    </>
  );
}
