import {
  clientHomeCopy,
  clientTeamCopy,
  formatMoney,
  freightCopy,
  loadsCopy,
  shellCopy,
  tripProgressCopy,
  waveWWebCopy,
} from '@transport/shared';
import type { Metadata } from 'next';
import Link from 'next/link';

import { ShipperAttention } from '@/components/client/attention-list';
import { LoadsTable } from '@/components/client/loads-table';
import { Panel, panelLink } from '@/components/ui/panel';
import { ClientTripBadge } from '@/components/client/client-state-badge';
import { buttonVariants } from '@/components/ui/button';
import { ValueRow } from '@/components/ui/cell';
import { Empty } from '@/components/ui/empty';
import { KpiGrid, KpiTile } from '@/components/ui/kpi-tile';
import { Money } from '@/components/ui/money';
import { PageHeader } from '@/components/ui/page-header';
import { Pill } from '@/components/ui/pill';
import { Steps } from '@/components/ui/steps';
import { attentionOf } from '@/lib/client/attention';
import { ATTENTION_SHOWN, loadClientDashboard } from '@/lib/client/dashboard';
import { tripProgress } from '@/lib/client/trip-progress';
import { shipperContext } from '@/lib/loads/queries';
import { paths, tripPath } from '@/lib/routing';

const c = clientHomeCopy;

export const metadata: Metadata = { title: shellCopy.shipperHome.title };

/**
 * The client's start (docs/plan-fulmis.md §1.5, V3): a dashboard. The four
 * indicators, what waits for the client (one action per row), the alive loads
 * as a table, the trip on the road with its steps and the portfolio. The one
 * filled primary is "Nueva carga", in the header.
 */
export default async function ShipperHomePage() {
  const { supabase, companyId, viewer, can } = await shipperContext(paths.shipper);
  const seesLoads = can('loads.view');
  const seesTrips = can('trips.view');
  const seesPayments = can('payments.view');
  // The documents to correct or renew are in "Requiere tu atención".
  const seesCompany = can('company.manage');
  const seesFigures = seesLoads || seesTrips || seesPayments;
  if (!seesFigures && !seesCompany) {
    // N8: an employee without a permission that has a panel here.
    const n = clientTeamCopy.noPermissions;
    return (
      <>
        <PageHeader title={c.title} description={viewer.company?.legalName} />
        {!can('team.manage') && <Empty title={n.title} description={n.description} />}
      </>
    );
  }
  const data = await loadClientDashboard(supabase, companyId);
  const { kpis, totals, currentTrip } = data;
  const waiting = attentionOf(data.attention, can);
  const attention = waiting.slice(0, ATTENTION_SHOWN);

  return (
    <>
      <PageHeader
        title={c.title}
        description={viewer.company?.legalName}
        action={
          can('loads.send') && (
            <Link href={paths.newLoad} className={buttonVariants()}>
              {loadsCopy.home.cta}
            </Link>
          )
        }
      />

      {seesFigures && (
        <KpiGrid aria-label={c.summary} className="mb-8">
          {/* Each tile is a direct child: the grid takes its columns from how many there are.
            The carriers' offers are the client's only on a load published directly
            before N4; otherwise, its quotes. */}
          {seesLoads &&
            (kpis.offers > 0 ? (
              <KpiTile
                label={c.kpis.offers}
                value={kpis.offers}
                hint={c.kpis.offersHint(kpis.offerLoads)}
                href={`${paths.shipperLoads}?estado=searching`}
                attention
              />
            ) : (
              <KpiTile
                label={waveWWebCopy.clientLoads.quotesKpi}
                value={kpis.quotes}
                hint={waveWWebCopy.clientLoads.quotesHint(kpis.toQuote)}
                href={`${paths.shipperLoads}?estado=quoted`}
                attention={kpis.quotes > 0}
              />
            ))}
          {seesLoads && (
            <KpiTile
              label={c.kpis.searching}
              value={kpis.searching}
              hint={c.kpis.searchingHint(kpis.searching)}
              href={`${paths.shipperLoads}?estado=searching`}
            />
          )}
          {seesTrips && (
            <KpiTile
              label={c.kpis.trips}
              value={kpis.trips}
              hint={c.kpis.tripsHint(kpis.toConfirm)}
              href={paths.shipperTrips}
            />
          )}
          {seesPayments && (
            <KpiTile
              label={c.kpis.balance}
              value={formatMoney(totals.balanceCents)}
              hint={
                totals.overdueCents > 0
                  ? c.kpis.balanceOverdue(formatMoney(totals.overdueCents))
                  : c.kpis.balanceClear
              }
              href={paths.shipperPortfolio}
            />
          )}
        </KpiGrid>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start">
        <div className="min-w-0 space-y-6">
          <Panel
            title={c.attention.title}
            count={waiting.length > 0 && <Pill tone="attention">{waiting.length}</Pill>}
          >
            <ShipperAttention items={attention} hidden={waiting.length - attention.length} />
          </Panel>

          {seesLoads && (
            <Panel
              title={c.activeLoads.title}
              action={
                data.activeLoadsTotal > 0 && (
                  <Link href={paths.shipperLoads} className={panelLink}>
                    {c.activeLoads.seeAll}
                  </Link>
                )
              }
            >
              {data.activeLoads.length === 0 ? (
                <Empty
                  variant="plain"
                  title={c.activeLoads.empty}
                  description={waveWWebCopy.clientLoads.activeHelp}
                  className="py-10"
                />
              ) : (
                <LoadsTable
                  rows={data.activeLoads}
                  className="border-0 max-sm:px-4 max-sm:pt-4 max-sm:pb-4"
                />
              )}
            </Panel>
          )}
        </div>

        <div className="min-w-0 space-y-6">
          {seesTrips && (
            <Panel
              title={c.currentTrip.title}
              action={
                <Link
                  href={currentTrip ? tripPath(currentTrip.id) : paths.shipperTrips}
                  className={panelLink}
                >
                  {currentTrip ? c.currentTrip.open : c.currentTrip.seeAll}
                </Link>
              }
            >
              {currentTrip ? (
                <div className="space-y-5 px-5 py-4">
                  <div className="space-y-2">
                    <ClientTripBadge status={currentTrip.status} />
                    <p className="text-title3 text-text">{currentTrip.route}</p>
                    {currentTrip.carrierName && (
                      <p className="text-footnote text-text-dim">{currentTrip.carrierName}</p>
                    )}
                  </div>
                  <Steps label={tripProgressCopy.label} steps={tripProgress(currentTrip.status)} />
                </div>
              ) : (
                <Empty
                  variant="plain"
                  title={c.currentTrip.none}
                  description={waveWWebCopy.clientLoads.tripsHelp}
                  className="py-10"
                />
              )}
            </Panel>
          )}

          {seesPayments && (
            <Panel
              title={c.portfolio.title}
              action={
                <Link href={paths.shipperPortfolio} className={panelLink}>
                  {c.portfolio.open}
                </Link>
              }
            >
              <ValueRow label={freightCopy.portfolio.overdue}>
                <Money
                  cents={totals.overdueCents}
                  className={totals.overdueCents > 0 ? 'text-red-text' : undefined}
                />
              </ValueRow>
              <ValueRow label={freightCopy.portfolio.upcoming}>
                <Money cents={totals.upcomingCents} />
              </ValueRow>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
