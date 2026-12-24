import {
  brokeredCopy,
  cargoTypeLabels,
  clientListsCopy,
  clientLoadState,
  clientTripsCopy,
  formatDateTime,
  formatMoney,
  loadsCopy,
  loadUnitFacts,
  offersCopy,
  specialRequirementLabels,
  urgentQuoteCopy,
  waveWWebCopy,
} from '@transport/shared';
import { ChevronLeft } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { Notice } from '@/components/auth-forms';
import { ClientLoadBadge } from '@/components/client/client-state-badge';
import {
  ApproveQuoteButton,
  RejectQuoteButton,
  SendDraftButton,
} from '@/components/loads/brokered-quote';
import { CancelLoadForm } from '@/components/loads/load-actions';
import { LoadRouteMap } from '@/components/loads/load-route-map';
import { RouteMap } from '@/components/loads/route-map';
import { OfferBoard } from '@/components/offers/offer-board';
import { PageSection } from '@/components/page-section';
import { RealtimeRefresh } from '@/components/realtime/realtime-refresh';
import { ShareDialog } from '@/components/share/share-dialog';
import { AssignedTruckCard } from '@/components/trips/assigned-truck-card';
import { SiteDwellGroup } from '@/components/trips/site-dwell';
import { buttonVariants } from '@/components/ui/button';
import { ValueRow } from '@/components/ui/cell';
import { DetailLayout, DetailRail, RailActions, RailSection } from '@/components/ui/detail-layout';
import { Empty } from '@/components/ui/empty';
import { Group } from '@/components/ui/group';
import { Money } from '@/components/ui/money';
import { PageHeader } from '@/components/ui/page-header';
import { requestUrgentQuoteAction } from '@/lib/client/urgent-quote-actions';
import { ownSiteDwells } from '@/lib/dwell';
import { getCompanyLoad, serverRoadFactor, shipperContext } from '@/lib/loads/queries';
import { shipperLoadActions } from '@/lib/loads/status';
import { getOfferBoard } from '@/lib/offers/queries';
import { editLoadPath, loadPath, paths, tripPath } from '@/lib/routing';
import { listActiveShareLinks } from '@/lib/share-links/queries';
import { getProviderDecisions } from '@/lib/shared-documents/queries';
import { getCarrierRatings } from '@/lib/ratings/queries';
import { findLoadTrip, getAssignedTruck } from '@/lib/trips/queries';
import { cn } from '@/lib/utils';

const c = loadsCopy.detail;
const b = brokeredCopy.shipper;
const number = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 2 });

export const metadata: Metadata = { title: loadsCopy.list.title };

/**
 * One load of the shipper (V3, §1.5): the offers first, as cards with their
 * buttons, then the details, the route and the times at the shipper's sites;
 * on the right a rail with the price, the windows and the cancellation. The
 * one primary (follow the trip, send the draft to Logística, approve the quoted price,
 * or accept the best offer) is always in the first screen.
 */
export default async function LoadDetailPage({ params }: PageProps<'/cliente/cargas/[id]'>) {
  const { id } = await params;
  const { supabase, companyId, can } = await shipperContext(loadPath(id), 'loads.view');
  const load = await getCompanyLoad(supabase, companyId, id);
  if (!load) notFound();
  // A load sent to Logística (I6) is negotiated by it: the client never sees
  // the carriers' offers (nor can read them).
  const direct =
    !load.brokered && load.proposed_price_cents !== null
      ? { ...load, proposed_price_cents: load.proposed_price_cents }
      : null;
  const offers = direct && direct.status !== 'draft' ? await getOfferBoard(supabase, direct) : [];
  const state = clientLoadState({
    status: load.status,
    quoteStatus: load.brokered_status,
    tripStatus: load.trip_status,
  });
  // N10: a load whose price fell because the client changed it says so.
  const helpKey = state === 'requested' && load.reopened_at !== null ? 'reopened' : state;
  const help = helpKey in b.stageHelp ? b.stageHelp[helpKey as keyof typeof b.stageHelp] : null;
  const decisions = await getProviderDecisions(supabase, {
    shipperCompanyId: companyId,
    carrierCompanyIds: offers.map((row) => row.carrierCompanyId),
  });
  const providerStates = Object.fromEntries(
    [...decisions].map(([carrierId, decision]) => [carrierId, decision.status]),
  );
  const actions = shipperLoadActions(load.status, load.brokered);
  // Item 7: the client can ask Logística to quote urgently while the load waits
  // for a quote; once asked, the button gives way to the requested state.
  const urgentRequested = load.urgent_quote_requested_at !== null;
  const urgentEligible = can('loads.send') && state === 'requested';
  // accept_offer creates the trip together with the acceptance (B06).
  const trip = load.accepted_offer_id ? await findLoadTrip(supabase, companyId, load.id) : null;
  const tripId = trip?.id ?? null;
  // A published load can be shared with anyone, read-only (G7, D23). Its
  // active links stay listed (and revocable) after it leaves the market.
  const shareable = load.status === 'published' || load.status === 'negotiating';
  const [shareLinks, siteDwells, truck, carrierRatings] = await Promise.all([
    listActiveShareLinks(supabase, { loadId: load.id }),
    // H5: how long trucks usually take at the shipper's own pickup and delivery.
    ownSiteDwells(supabase, load),
    // N5: only an account that may see trips has one here.
    trip ? getAssignedTruck(supabase, trip.id) : null,
    // N7: the stars of the carriers that made an offer, or of the one that took the trip.
    getCarrierRatings(supabase, [
      ...(trip ? [trip.carrierCompanyId] : []),
      ...offers.map((row) => row.carrierCompanyId),
    ]),
  ]);
  const origin = { lat: load.origin_lat, lng: load.origin_lng, label: load.origin_city };
  const destination = {
    lat: load.destination_lat,
    lng: load.destination_lng,
    label: load.destination_city,
  };
  const range = (start: string, end: string) =>
    c.window(formatDateTime(start), formatDateTime(end));

  const optional = (value: string | null, format: (v: string) => string) =>
    value === null ? null : format(value);
  const money = (cents: number | null) => (cents === null ? null : formatMoney(cents));
  // Label and value; rows without a value are left out. The price and the
  // windows live in the rail.
  const rows: [string, string | null][] = [
    [c.cargoType, cargoTypeLabels[load.cargo_type]],
    [c.cargo, load.description],
    [c.weight, c.weightValue(number.format(load.weight_kg))],
    [c.volume, load.volume_m3 === null ? null : c.volumeValue(number.format(load.volume_m3))],
    ...loadUnitFacts(load),
    [
      c.requirements,
      load.special_requirements.length === 0
        ? c.noRequirements
        : load.special_requirements.map((r) => specialRequirementLabels[r]).join(', '),
    ],
    [c.requirementsText, load.requirements_text],
    [c.declaredValue, money(load.declared_value_cents)],
    [c.insuranceRequirements, load.insurance_requirements],
    ...(load.brokered
      ? ([[b.targetLabel, money(load.target_price_cents)]] satisfies [string, string | null][])
      : []),
    [
      (load.brokered ? load.target_price_cents : load.proposed_price_cents) === null
        ? c.tollsNoPrice
        : c.tolls,
      money(load.tolls_cents),
    ],
    [c.managerNotes, load.manager_notes],
    [c.notes, load.notes],
    [c.created, formatDateTime(load.created_at)],
    [waveWWebCopy.clientLoads.quotedAt, optional(load.quoted_at, formatDateTime)],
    [c.searchingSince, optional(load.published_at, formatDateTime)],
    [c.cancelled, optional(load.cancelled_at, formatDateTime)],
    // A cancelled trip has the structured reason (G5); a load cancelled before, its own text.
    [c.cancellationReason, trip?.cancellation ?? load.cancellation_reason],
  ];
  const details = rows.filter((row): row is [string, string] => row[1] !== null);

  // The amount of the rail: the agreed price once contracted, else the client's price.
  const price =
    load.agreed_price_cents !== null
      ? { label: c.agreedPrice, cents: load.agreed_price_cents }
      : {
          label: load.brokered ? b.priceLabel : actions.send ? b.targetLabel : c.price,
          cents: load.proposed_price_cents,
        };

  const o = offersCopy.board;
  return (
    <>
      <RealtimeRefresh table="offers" column="load_id" value={load.id} />
      <Link
        href={paths.shipperLoads}
        className={cn(buttonVariants({ variant: 'link' }), 'mb-4 gap-1 text-subhead')}
      >
        <ChevronLeft aria-hidden className="size-4" />
        {c.back}
      </Link>
      <PageHeader
        title={`${load.origin_city} → ${load.destination_city}`}
        status={<ClientLoadBadge load={load} />}
        description={`${load.origin_address} → ${load.destination_address}`}
        action={
          // The one primary: follow the trip once contracted, send a draft,
          // approve the quoted price. While offers wait, it is on the best one.
          <>
            {can('loads.send') && (shareable || shareLinks.length > 0) && (
              <ShareDialog
                kind="load_public"
                targetId={load.id}
                links={shareLinks}
                canCreate={shareable}
              />
            )}
            {can('loads.send') && actions.edit && (
              <Link
                href={editLoadPath(load.id)}
                className={buttonVariants({ variant: 'secondary' })}
              >
                {c.edit}
              </Link>
            )}
            {tripId && can('trips.view') && (
              <Link href={tripPath(tripId)} className={buttonVariants()}>
                {clientTripsCopy.loadLink}
              </Link>
            )}
            {can('loads.send') && actions.send && (
              <SendDraftButton loadId={load.id} targetPriceCents={load.proposed_price_cents} />
            )}
            {can('quotes.respond') && state === 'quoted' && load.proposed_price_cents !== null && (
              <>
                <RejectQuoteButton
                  loadId={load.id}
                  priceCents={load.proposed_price_cents}
                  revision={load.revision ?? 1}
                />
                <ApproveQuoteButton
                  loadId={load.id}
                  priceCents={load.proposed_price_cents}
                  revision={load.revision ?? 1}
                />
              </>
            )}
          </>
        }
      />

      <DetailLayout
        rail={
          <DetailRail>
            <RailSection label={price.label}>
              {price.cents === null ? (
                <p className="text-title3 text-text-dim">{b.toQuote}</p>
              ) : (
                <Money cents={price.cents} size="numeral" className="block" />
              )}
            </RailSection>
            <RailSection label={c.pickup}>
              <p className="text-subhead text-text">
                {range(load.pickup_window_start, load.pickup_window_end)}
              </p>
            </RailSection>
            <RailSection label={c.delivery}>
              <p className="text-subhead text-text">
                {range(load.delivery_window_start, load.delivery_window_end)}
              </p>
            </RailSection>
            {urgentEligible && (
              <RailSection label={urgentQuoteCopy.title}>
                {urgentRequested ? (
                  <p className="text-subhead text-text-dim" data-testid="urgent-quote-requested">
                    {urgentQuoteCopy.requested}
                  </p>
                ) : (
                  <form action={requestUrgentQuoteAction.bind(null, load.id)} className="grid gap-2">
                    <p className="text-subhead text-text-dim">{urgentQuoteCopy.description}</p>
                    <button
                      type="submit"
                      className={buttonVariants({ variant: 'secondary' })}
                      data-testid="urgent-quote-button"
                    >
                      {urgentQuoteCopy.button}
                    </button>
                  </form>
                )}
              </RailSection>
            )}
            {can('loads.send') && actions.cancel && (
              <RailSection>
                <RailActions>
                  <CancelLoadForm loadId={load.id} />
                </RailActions>
              </RailSection>
            )}
          </DetailRail>
        }
      >
        {actions.send && <Notice tone="info">{b.draftNotice}</Notice>}

        {load.brokered ? (
          <PageSection title={b.title}>
            <div data-testid="brokered-load">
              {help ? (
                <Notice tone="info">
                  {help}
                  {state === 'quoted' && ` ${b.cancelHint}`}
                </Notice>
              ) : null}
            </div>
          </PageSection>
        ) : actions.send ? null : (
          <PageSection title={o.title} description={`${o.description} ${o.live}`}>
            {offers.length > 0 ? (
              <OfferBoard
                loadId={load.id}
                rows={offers}
                providerStates={providerStates}
                ratings={Object.fromEntries(carrierRatings)}
                canRespond={can('quotes.respond')}
              />
            ) : (
              <Empty title={o.empty} />
            )}
          </PageSection>
        )}

        {trip && (
          <AssignedTruckCard
            truck={truck}
            carrier={trip.carrier}
            rating={carrierRatings.get(trip.carrierCompanyId) ?? null}
            cancelled={trip.status === 'cancelled'}
          />
        )}

        <PageSection title={clientListsCopy.load.details}>
          <Group>
            {details.map(([label, value]) => (
              <ValueRow key={label} label={label}>
                {value}
              </ValueRow>
            ))}
          </Group>
        </PageSection>

        <PageSection title={c.route}>
          {load.status === 'cancelled' ? (
            <RouteMap origin={origin} destination={destination} roadFactor={serverRoadFactor()} />
          ) : (
            // X13: an estimate also once there is a trip, whose own route is the carrier's (D31-E1).
            <LoadRouteMap
              loadId={load.id}
              unitType={load.unit_type}
              weightKg={load.weight_kg}
              hazmat={load.special_requirements.includes('hazmat_permit')}
              origin={origin}
              destination={destination}
              roadFactor={serverRoadFactor()}
            />
          )}
        </PageSection>

        <SiteDwellGroup pickup={siteDwells.pickup} delivery={siteDwells.delivery} />
      </DetailLayout>
    </>
  );
}
