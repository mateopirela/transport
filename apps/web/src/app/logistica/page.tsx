import {
  formatBps,
  formatDateTime,
  formatCalendarDate,
  logisticsHomeCopy,
  logisticsHomeIsEmpty,
  logisticsHomeTiles,
  todayInMexicoCity,
  type LogisticsHomeTile,
  type LogisticsHomeTileKey,
} from '@transport/shared';
import type { Metadata } from 'next';
import Link from 'next/link';

import { PageSection } from '@/components/page-section';
import { AttentionList, type AttentionRow } from '@/components/ui/attention-list';
import { buttonVariants } from '@/components/ui/button';
import { Empty } from '@/components/ui/empty';
import { KpiGrid, KpiTile } from '@/components/ui/kpi-tile';
import { Notice } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import { Panel, panelLink } from '@/components/ui/panel';
import { Pill } from '@/components/ui/pill';
import { canReadLoads, financeAccess } from '@/lib/logistics/access';
import { logisticsContext } from '@/lib/logistics/context';
import {
  loadHomeCounts,
  loadHomeFinance,
  loadPendingPayments,
  loadUrgentLoads,
  loadUrgentQuotes,
} from '@/lib/logistics/home';
import { financeHref } from '@/lib/logistics/finance-url';
import { logisticsLoadPath, paths } from '@/lib/routing';

const c = logisticsHomeCopy;

export const metadata: Metadata = { title: c.title };

/** A read the board can do without: when it fails, its part is left out and the page says so. */
function optional<T>(read: Promise<T>): Promise<T | null> {
  return read.catch(() => null);
}

/** Where each tile leads: the list already filtered. */
const TILE_HREFS: Record<LogisticsHomeTileKey, string> = {
  toQuote: `${paths.logisticsLoads}?etapa=toQuote`,
  quotesWaiting: `${paths.logisticsLoads}?etapa=waitingClient`,
  pendingOffers: `${paths.logisticsLoads}?etapa=published`,
  activeTrips: paths.logisticsTrips,
  openIncidents: `${paths.logisticsTrips}?vista=incidencias&estado=abiertas`,
  pendingPayments: financeHref({ view: 'payments' }),
  revenue: paths.logisticsFinance,
  margin: paths.logisticsFinance,
};

/**
 * Inicio (L12, L-D1, L-D2): the board of Logística. What waits for them (loads
 * to quote, quotes waiting for the client, offers), what is on the road
 * (active trips, incidents), the quotes the clients asked for as urgent (Q5),
 * the loads picked up within 48 hours with a direct link and, for
 * who sees Finanzas and only when it answers, the month's revenue and margin. Each count comes from an RPC that gives it only to who holds its key,
 * so a tile an account may not read is never drawn; the access check here only
 * decides what to draw.
 */
export default async function LogisticsPage() {
  const { supabase, access } = await logisticsContext(paths.logistics, ['home']);
  const can = financeAccess(access);
  const [counts, finance, pendingPayments] = await Promise.all([
    optional(loadHomeCounts(supabase)),
    // Only who sees Finanzas (M1b); another employee's board never asks.
    can.view ? optional(loadHomeFinance(supabase)) : Promise.resolve(null),
    // The same for the payments to authorize (M1): undefined asks for no tile.
    can.authorize ? loadPendingPayments(supabase) : Promise.resolve(undefined),
  ]);
  if (!counts) {
    return (
      <>
        <PageHeader title={c.title} description={c.description} />
        <Notice tone="error">{c.unavailable}</Notice>
      </>
    );
  }
  const reads = counts.urgentLoads !== null;
  const [urgent, urgentQuotes] = reads
    ? await Promise.all([optional(loadUrgentLoads(supabase)), optional(loadUrgentQuotes(supabase))])
    : [null, null];
  const tiles = logisticsHomeTiles({
    seesFinance: can.view,
    authorizesPayments: can.authorize,
    counts,
    finance,
    ...(pendingPayments === undefined ? {} : { pendingPayments }),
  });
  if (logisticsHomeIsEmpty(tiles, counts.urgentLoads)) {
    return (
      <>
        <PageHeader title={c.title} description={c.description} />
        <Empty title={c.empty.title} description={c.empty.description} />
      </>
    );
  }

  const hint = (tile: LogisticsHomeTile): string | undefined => {
    if (tile.key === 'activeTrips' && (counts.delayedTrips ?? 0) > 0) {
      return c.delayedHint(counts.delayedTrips ?? 0);
    }
    if (tile.key === 'margin') {
      return finance?.marginBps !== undefined && finance.marginBps !== null
        ? c.marginHint(formatBps(finance.marginBps))
        : undefined;
    }
    return c.tiles[tile.key].hint;
  };
  const group = (key: LogisticsHomeTile['group']) => tiles.filter((tile) => tile.group === key);
  const grid = (key: LogisticsHomeTile['group']) => (
    <KpiGrid aria-label={c.sections[key]}>
      {group(key).map((tile) => (
        <KpiTile
          key={tile.key}
          label={c.tiles[tile.key].label}
          value={tile.count}
          cents={tile.cents}
          hint={hint(tile)}
          href={TILE_HREFS[tile.key]}
          attention={tile.attention}
        />
      ))}
    </KpiGrid>
  );

  const rows: AttentionRow[] = (urgent ?? []).map((load) => {
    const late = load.late;
    const detail = [
      c.urgent.detail(load.shipperName, formatDateTime(load.pickupAt)),
      c.urgent.quoteStatus[load.quoteStatus],
      load.pendingOffers > 0 ? c.urgent.offers(load.pendingOffers) : null,
    ]
      .filter(Boolean)
      .join(' · ');
    return {
      key: load.id,
      tag: late ? c.urgent.tagLate : c.urgent.tagSoon,
      tone: late ? 'problem' : 'attention',
      title: load.route,
      detail,
      href: logisticsLoadPath(load.id),
      action: c.urgent.action,
    };
  });
  // Q5: what the clients asked to be quoted first, whenever the pickup is.
  const quoteRows: AttentionRow[] = (urgentQuotes?.rows ?? []).map((load) => ({
    key: load.load_id,
    tag: c.urgentQuotes.tag,
    tone: 'problem',
    title: `${load.origin_city} → ${load.destination_city}`,
    detail: c.urgentQuotes.detail(
      load.shipper_name,
      formatDateTime(load.urgent_requested_at ?? load.requested_at),
      formatDateTime(load.pickup_window_start),
    ),
    href: logisticsLoadPath(load.load_id),
    action: c.urgentQuotes.action,
  }));
  const quotesBeyond = Math.max(0, (urgentQuotes?.total ?? 0) - quoteRows.length);
  const beyond = Math.max(0, (counts.urgentLoads ?? 0) - rows.length);
  const hasLoadsTab = canReadLoads(access);

  return (
    <>
      <PageHeader
        eyebrow={formatCalendarDate(todayInMexicoCity())}
        title={c.title}
        description={c.description}
        action={
          hasLoadsTab ? (
            <Link href={paths.logisticsLoads} className={buttonVariants({ variant: 'primary' })}>
              {c.openLoads}
            </Link>
          ) : undefined
        }
      />
      <div className="space-y-10">
        {group('loads').length > 0 && (
          <PageSection title={c.sections.loads}>{grid('loads')}</PageSection>
        )}
        {/* Only while there is one, or when it could not be read. */}
        {reads && (urgentQuotes === null || urgentQuotes.total > 0) && (
          <Panel
            title={c.urgentQuotes.title}
            count={
              urgentQuotes !== null && (
                <Pill tone="problem">{c.urgentQuotes.count(urgentQuotes.total)}</Pill>
              )
            }
            action={
              quotesBeyond > 0 ? (
                <Link href={`${paths.logisticsLoads}?urgente=1`} className={panelLink}>
                  {c.urgentQuotes.seeAll}
                </Link>
              ) : undefined
            }
          >
            {urgentQuotes === null ? (
              <div className="px-5 py-6">
                <p className="text-footnote text-text-dim">{c.unavailable}</p>
              </div>
            ) : (
              <AttentionList
                rows={quoteRows}
                footer={quotesBeyond > 0 ? c.urgentQuotes.more(quotesBeyond) : undefined}
              />
            )}
          </Panel>
        )}
        {reads && (
          <Panel
            title={c.urgent.title}
            count={
              (counts.urgentLoads ?? 0) > 0 && (
                <Pill tone="attention">{c.urgent.count(counts.urgentLoads ?? 0)}</Pill>
              )
            }
            action={
              beyond > 0 ? (
                <Link href={paths.logisticsLoads} className={panelLink}>
                  {c.urgent.seeAll}
                </Link>
              ) : undefined
            }
          >
            {urgent === null ? (
              <div className="px-5 py-6">
                <p className="text-footnote text-text-dim">{c.unavailable}</p>
              </div>
            ) : (
              <AttentionList
                rows={rows}
                footer={beyond > 0 ? c.urgent.more(beyond) : undefined}
                empty={
                  <div className="space-y-1 px-5 py-6">
                    <p className="text-subhead font-semibold text-text">{c.urgent.emptyTitle}</p>
                    <p className="text-footnote text-text-dim">{c.urgent.emptyBody}</p>
                  </div>
                }
              />
            )}
          </Panel>
        )}
        {group('trips').length > 0 && (
          <PageSection title={c.sections.trips}>{grid('trips')}</PageSection>
        )}
        {group('payments').length > 0 && (
          <PageSection title={c.sections.payments}>{grid('payments')}</PageSection>
        )}
        {group('finance').length > 0 && (
          <PageSection title={c.sections.finance}>{grid('finance')}</PageSection>
        )}
      </div>
    </>
  );
}
