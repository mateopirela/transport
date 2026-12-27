import {
  assignedRouteFromSuggestion,
  brokeredCopy,
  carrierLoadsCopy,
  carrierWebCopy,
  chatCopy,
  dwellCopy,
  formatDistance,
  isRouteAvailable,
  loadAxleCount,
  roadsCopy,
  suggestLoadRoad,
  unitLabel,
  unitTypeLabels,
  uuidField,
} from '@transport/shared';
import type { Metadata } from 'next';
import { LoadDetails, loadRoute } from '@/components/carrier/load-details';
import { MissingUnitDataNotice } from '@/components/carrier/missing-unit-data';
import { CarrierNegotiationPanel } from '@/components/carrier/negotiation-panel';
import { RECOMMENDED_UNIT_PARAM } from '@/components/carrier/recommendation-card';
import { AssignedRouteSection } from '@/components/carrier/assigned-route';
import { SuggestedRoute } from '@/components/carrier/suggested-route';
import { ChatPanel } from '@/components/chat/chat-panel';
import { LoadRouteMap } from '@/components/loads/load-route-map';
import { LoadStatusBadge } from '@/components/loads/load-status-badge';
import { RouteMap } from '@/components/loads/route-map';
import { BackLink, PageSection } from '@/components/page-section';
import { RealtimeRefresh } from '@/components/realtime/realtime-refresh';
import { DetailLayout } from '@/components/ui/detail-layout';
import { Notice } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import {
  assignedRouteWarnings,
  loadRouteSource,
  mapRouteOf,
  routeWarningsApply,
} from '@/lib/carrier/assigned-route';
import { carrierContext } from '@/lib/carrier/context';
import {
  emptyLegs,
  getCarrierLoad,
  getLoadNegotiation,
  listCarrierUnits,
  missingLoadData,
  offerUnitIds,
} from '@/lib/carrier/loads';
import { loadRoadContext } from '@/lib/carrier/roads';
import { findCarrierTripRoute } from '@/lib/carrier/trips';
import { getChat } from '@/lib/chat/queries';
import { loadPickupDwell } from '@/lib/dwell';
import { serverRoadFactor } from '@/lib/loads/queries';
import { carrierLoadPath, carrierTripPath, paths } from '@/lib/routing';

const c = carrierWebCopy.detail;

export const metadata: Metadata = { title: carrierLoadsCopy.detail.title };

/**
 * Load detail for the carrier staff (G10a; B19 on the app): the map with the
 * trace of the route its trip is assigned (T2, D31-E1: mandatory, by road)
 * next to its segments, tolls and kilometres; the empty km of the nearest
 * compatible unit; the negotiation of the company (offer, counter, accept,
 * reject, withdraw) and its chat; and the load's data. The offer never asks
 * for a business unit (D19-E2): it comes from the truck.
 */
export default async function CarrierLoadPage({
  params,
  searchParams,
}: PageProps<'/transportista/cargas/[id]'>) {
  const { id } = await params;
  const { supabase, viewer, companyId, units } = await carrierContext(carrierLoadPath(id));
  const recommendedFor = uuidField.safeParse((await searchParams)[RECOMMENDED_UNIT_PARAM]);
  const [load, negotiation] = await Promise.all([
    getCarrierLoad(supabase, id),
    getLoadNegotiation(supabase, companyId, id),
  ]);
  // With a negotiation under way, only its business unit's units may be
  // proposed (make_offer, counter_offer).
  const carrierUnits = await listCarrierUnits(
    supabase,
    companyId,
    negotiation ? [negotiation.businessUnitId] : units.ids,
  );
  const back = <BackLink href={paths.carrierLoads}>{c.back}</BackLink>;
  if (!load) {
    return (
      <>
        {back}
        <Notice tone="info">{c.notFound}</Notice>
      </>
    );
  }
  // Compatible units nearest first; the unit it was recommended for leads.
  const legs = await emptyLegs(supabase, load, carrierUnits);
  const preferred = recommendedFor.success ? recommendedFor.data : null;
  legs.sort((a, b) => Number(b.vehicleId === preferred) - Number(a.vehicleId === preferred));
  const best = legs[0];
  // Only a unit the matching vetted (ready, compatible, free in time) is
  // proposed by default; an availability estimate just informs the distance.
  const defaultUnit = legs.find((leg) => leg.source === 'matching')?.vehicleId ?? null;
  const labels = new Map(carrierUnits.map((u) => [u.id, unitLabel(u)]));
  const [chat, trip, roadContext, pickupDwell, incomplete, offerUnits] = await Promise.all([
    negotiation?.conversationId
      ? getChat(supabase, negotiation.conversationId, companyId)
      : Promise.resolve(null),
    // The company's trip of a won load (G10b) with the route saved for it
    // (D31-E1); RLS hides anyone else's.
    findCarrierTripRoute(supabase, companyId, load.id),
    loadRoadContext(supabase),
    // H5: the typical waiting and loading time at its pickup, at that hour.
    loadPickupDwell(supabase, load),
    missingLoadData(supabase, [load.id]),
    offerUnitIds(supabase, load.id),
  ]);
  // H4, X13: the suggested road, for the kind of unit the load asks for (its axles
  // pick the toll class), the same the map's road is drawn for.
  const roadAxles = loadAxleCount(load.unit_type);
  const road = suggestLoadRoad(roadContext, load, roadAxles);
  const tripId = trip?.tripId ?? null;
  const missing = incomplete.get(load.id);
  // D31-E1: one route on the map and in the list. Before the trip is
  // assigned, what the catalog would assign today; after, the route stored
  // with the trip (what its operator confirms), whatever the catalog or the
  // preferences say now; a trip assigned without a route shows none.
  const routeSource = loadRouteSource(trip);
  const assigned =
    routeSource === 'trip'
      ? (trip?.route ?? null)
      : routeSource === 'catalog' && road.source === 'catalog'
        ? assignedRouteFromSuggestion(road, roadContext.corridors)
        : null;
  const pickup = { lat: load.origin_lat, lng: load.origin_lng };
  const delivery = { lat: load.destination_lat, lng: load.destination_lng };

  return (
    <>
      {/* Only its own offers: a carrier never follows its competitors (AWS10). */}
      <RealtimeRefresh
        table="offers"
        column="load_id"
        value={load.id}
        carrierCompanyId={companyId}
      />
      {back}
      <PageHeader
        title={loadRoute(load)}
        status={<LoadStatusBadge status={load.status} />}
        description={`${load.origin_city}, ${load.origin_state} → ${load.destination_city}, ${load.destination_state}`}
      />

      <DetailLayout
        rail={
          <CarrierNegotiationPanel
            load={{
              id: load.id,
              status: load.status,
              proposedPriceCents: load.proposed_price_cents,
              brokered: load.brokered,
              publishedAt: load.published_at,
            }}
            offers={negotiation?.offers ?? []}
            units={carrierUnits.map((u) => ({
              id: u.id,
              label: unitLabel(u),
              businessUnitId: u.business_unit_id,
              fits: offerUnits.has(u.id),
            }))}
            needsUnit={units.operable.length > 1}
            defaultVehicleId={defaultUnit}
            negotiationBusinessUnitId={negotiation?.businessUnitId ?? null}
            tripHref={tripId ? carrierTripPath(tripId) : null}
          />
        }
      >
        {missing && <MissingUnitDataNotice data={missing} />}
        <PageSection title={c.route}>
          {routeSource === 'catalog' && load.status !== 'cancelled' ? (
            // X13: no trip to follow yet, so the road is the load's own.
            <LoadRouteMap
              loadId={load.id}
              unitType={load.unit_type}
              weightKg={load.weight_kg}
              hazmat={load.special_requirements.includes('hazmat_permit')}
              origin={{ ...pickup, label: load.origin_city }}
              destination={{ ...delivery, label: load.destination_city }}
              roadFactor={serverRoadFactor()}
              route={assigned ? mapRouteOf(assigned, pickup, delivery) : null}
              navigation
            />
          ) : (
            <RouteMap
              origin={{ ...pickup, label: load.origin_city }}
              destination={{ ...delivery, label: load.destination_city }}
              roadFactor={serverRoadFactor()}
              route={assigned ? mapRouteOf(assigned, pickup, delivery) : null}
              routePending={assigned !== null && !isRouteAvailable(assigned)}
            />
          )}
          <p className="text-subhead text-text-dim">
            {best
              ? c.emptyLeg(
                  formatDistance(best.emptyKm),
                  labels.get(best.vehicleId) ?? '',
                  best.start.city,
                )
              : c.emptyLegUnknown}
          </p>
        </PageSection>

        {routeSource === 'catalog' ? (
          <SuggestedRoute
            road={road}
            estimateFor={roadsCopy.estimateForLoad(unitTypeLabels[load.unit_type], roadAxles)}
            pickupDwell={pickupDwell}
          />
        ) : (
          <>
            <AssignedRouteSection
              route={trip?.route ?? null}
              started={trip?.status !== 'assigned'}
              // The unsafe stretches the suggestion warned of stay after the
              // assignment, now over the stored segments, until the trip ends.
              warnings={
                trip?.route && routeWarningsApply(trip.status)
                  ? assignedRouteWarnings(
                      trip.route,
                      roadContext.corridors,
                      load.pickup_window_start,
                    )
                  : null
              }
            />
            {pickupDwell && (
              <p className="text-subhead text-text-dim tabular-nums">
                {dwellCopy.pickup(pickupDwell)}
              </p>
            )}
          </>
        )}

        <PageSection title={c.details}>
          <LoadDetails load={load} />
        </PageSection>

        <PageSection
          title={carrierLoadsCopy.chat.title}
          description={chat && negotiation?.conversationId ? chatCopy.description : undefined}
        >
          {chat && negotiation?.conversationId ? (
            <ChatPanel
              conversationId={negotiation.conversationId}
              viewerId={viewer.userId}
              ownCompanyUserIds={chat.ownCompanyUserIds}
              initialMessages={chat.messages}
              initialReads={chat.reads}
              area="transportista"
            />
          ) : (
            <p className="text-subhead text-text-dim">
              {/* I6: Transport negotiates a brokered load with offers only. */}
              {load.brokered ? brokeredCopy.carrierChatClosed : carrierLoadsCopy.chat.unavailable}
            </p>
          )}
        </PageSection>
      </DetailLayout>
    </>
  );
}
