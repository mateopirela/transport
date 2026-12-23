import {
  assignedRouteFromSuggestion,
  brokeredCopy,
  cargoTypeLabels,
  carrierLoadsCopy,
  formatDateTime,
  loadAxleCount,
  loadMatchingCopy,
  loadUnitFacts,
  roadsCopy,
  specialRequirementLabels,
  suggestLoadRoad,
  unitTypeLabels,
  type DwellEstimate,
  type RoadContext,
} from '@transport/shared';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { KeyboardBottomBar } from '../../../components/keyboard-bar';
import { ChatPanel } from '../../../components/chat-panel';
import { DetailRow } from '../../../components/detail-row';
import { useNegotiation } from '../../../components/negotiation-panel';
import { RoutePreview } from '../../../components/route-preview';
import { ShareWithTeamButton } from '../../../components/share-button';
import { SuggestedRoute } from '../../../components/suggested-route';
import {
  Button,
  Group,
  LoadError,
  Money,
  Notice,
  Pill,
  Screen,
  SectionHeader,
  Skeleton,
  TextCell,
} from '../../../components/ui';
import {
  emptyLegs,
  hiddenLoadConversationId,
  listCarrierUnits,
  loadWithNegotiation,
  missingLoadData,
  offerUnitIds,
  watchLoadOffers,
  type CarrierUnit,
  type EmptyLeg,
  type LoadNegotiation,
  type MissingLoadData,
} from '../../../lib/loads-api';
import { loadPickupDwell } from '../../../lib/dwell-api';
import { loadRoadContext, loadRoadOfTrip, type LoadTripRoad } from '../../../lib/roads-api';
import { useCarrierData, type CarrierContext } from '../../../lib/use-carrier';
import { spacing, useTheme } from '../../../theme';

const copy = carrierLoadsCopy.detail;

/**
 * Load detail for the carrier (B19): the route and its freight first, the
 * negotiation with its next step ("Aceptar el precio propuesto", the offer)
 * fixed in the bottom bar, the route with the empty km of its nearest compatible unit,
 * the load's data and the chat.
 */
export default function LoadDetail() {
  const { id, vehicleId } = useLocalSearchParams<{ id: string; vehicleId?: string }>();

  const load = useCallback(
    async ({ client, companyId }: CarrierContext) => {
      const [negotiation, units, roads, tripRoad] = await Promise.all([
        loadWithNegotiation(client, companyId, id),
        listCarrierUnits(client, companyId),
        loadRoadContext(client),
        loadRoadOfTrip(client, companyId, id),
      ]);
      // Compatible units nearest first; the unit it was recommended for leads.
      const l = negotiation?.load;
      const [legs, pickupDwell, hiddenChatId, incomplete, offerUnits] = await Promise.all([
        negotiation ? emptyLegs(client, id, units) : Promise.resolve([]),
        // H5: the typical waiting and loading time at its pickup, at that hour.
        l ? loadPickupDwell(client, l) : Promise.resolve(null),
        // A load won by another carrier: its negotiation's chat stays (the
        // notification of a message opens here).
        negotiation ? Promise.resolve(null) : hiddenLoadConversationId(client, companyId, id),
        missingLoadData(client, l ? [l.id] : []),
        l ? offerUnitIds(client, l.id) : Promise.resolve(new Set<string>()),
      ]);
      legs.sort((a, b) => Number(b.vehicleId === vehicleId) - Number(a.vehicleId === vehicleId));
      return {
        negotiation,
        units,
        offerUnits,
        legs,
        roads,
        tripRoad,
        pickupDwell,
        hiddenChatId,
        missing: incomplete.get(id) ?? null,
      };
    },
    [id, vehicleId],
  );
  const { carrier, state, reload } = useCarrierData(load);

  // New offers or answers of the shipper refresh the negotiation.
  useEffect(() => {
    if (!carrier) return undefined;
    return watchLoadOffers(carrier.client, id, () => void reload(), carrier.companyId);
  }, [carrier, id, reload]);

  const header = <Stack.Screen options={{ title: copy.title }} />;
  if (state.status !== 'ready' || !carrier || !state.data.negotiation) {
    return (
      <Screen belowHeader>
        {header}
        {state.status === 'error' ? (
          <LoadError onRetry={() => void reload()} />
        ) : state.status === 'ready' && carrier ? (
          <>
            <Notice tone="warning">{copy.notFound}</Notice>
            {state.data.hiddenChatId ? (
              <>
                <SectionHeader title={carrierLoadsCopy.chat.title} />
                <ChatPanel client={carrier.client} conversationId={state.data.hiddenChatId} />
              </>
            ) : null}
          </>
        ) : (
          <Skeleton />
        )}
      </Screen>
    );
  }
  return (
    <>
      {header}
      <LoadBody
        carrier={carrier}
        negotiation={state.data.negotiation}
        units={state.data.units}
        offerUnits={state.data.offerUnits}
        legs={state.data.legs}
        roads={state.data.roads}
        tripRoad={state.data.tripRoad}
        pickupDwell={state.data.pickupDwell}
        missing={state.data.missing}
        offerSource={vehicleId ? 'recommendation' : 'search'}
        reload={reload}
      />
    </>
  );
}

/**
 * N3: the carrier sees the load although its unit lacks data the load asks
 * for: what is missing, and the way to complete it.
 */
function MissingUnitData({ data }: { data: MissingLoadData }) {
  const { type } = useTheme();
  const router = useRouter();
  const c = loadMatchingCopy.carrier;
  const trailer = data.missing.includes('trailer');
  // `/vehicle/new` registers a unit.
  const target = trailer ? 'new' : data.vehicleId;
  return (
    <Notice tone="attention" title={c.title}>
      <Text style={type.subhead}>{c.body(data.missing)}</Text>
      {target ? (
        <View style={styles.noticeAction}>
          <Button
            label={trailer ? c.addTrailer : c.complete}
            variant="plain"
            size="small"
            onPress={() => router.push({ pathname: '/vehicle/[id]', params: { id: target } })}
          />
        </View>
      ) : (
        <Text style={type.subhead}>{c.otherUnit}</Text>
      )}
    </Notice>
  );
}

function LoadBody({
  carrier,
  negotiation,
  units,
  offerUnits,
  legs,
  roads,
  tripRoad,
  pickupDwell,
  missing,
  offerSource,
  reload,
}: {
  carrier: CarrierContext;
  negotiation: LoadNegotiation;
  units: readonly CarrierUnit[];
  offerUnits: ReadonlySet<string>;
  legs: readonly EmptyLeg[];
  roads: RoadContext;
  tripRoad: LoadTripRoad;
  pickupDwell: DwellEstimate | null;
  missing: MissingLoadData | null;
  offerSource: 'recommendation' | 'search';
  reload: () => Promise<void>;
}) {
  const { type } = useTheme();
  const [barHeight, setBarHeight] = useState(0);
  const l = negotiation.load;
  const best = legs[0];
  const { section, bar } = useNegotiation({
    client: carrier.client,
    data: negotiation,
    units,
    offerUnits,
    defaultVehicleId: best?.vehicleId,
    offerSource,
    onChanged: reload,
  });
  const route = `${l.origin_city} → ${l.destination_city}`;
  // H4, X13: the suggested road, for the kind of unit the load asks for (its axles
  // pick the toll class), the same the map's road is drawn for.
  const roadAxles = loadAxleCount(l.unit_type);
  const road = suggestLoadRoad(roads, l, roadAxles);
  // D31-E1: the route of its trip, or the one it will be assigned, for the map and the navigation.
  const assigned =
    tripRoad.route ??
    (tripRoad.assigned || road.source === 'none'
      ? null
      : assignedRouteFromSuggestion(road, roads.corridors));

  return (
    <>
      <Screen belowHeader bottom={bar ? barHeight : 0} barOverKeyboard>
        <View style={styles.head}>
          <Text accessibilityRole="header" style={type.title2}>
            {route}
          </Text>
          <Text style={type.footnote}>
            {`${unitTypeLabels[l.unit_type]} · ${copy.window(
              formatDateTime(l.pickup_window_start),
              formatDateTime(l.pickup_window_end),
            )}`}
          </Text>
        </View>
        {/* The freight is the figure that decides; on a brokered load (I6) it is the rate. */}
        <View style={styles.price}>
          <Money cents={l.proposed_price_cents} size="numeral" label={copy.proposedPrice} />
          {l.brokered ? <Pill label={brokeredCopy.badge} tone="inactive" /> : null}
        </View>

        {missing ? <MissingUnitData data={missing} /> : null}

        {section}

        <SectionHeader title={copy.route} />
        <RoutePreview
          pickup={{
            city: l.origin_city,
            state: l.origin_state,
            lat: l.origin_lat,
            lng: l.origin_lng,
          }}
          delivery={{
            city: l.destination_city,
            state: l.destination_state,
            lat: l.destination_lat,
            lng: l.destination_lng,
          }}
          emptyLeg={best ? { km: best.emptyKm, start: best.start } : null}
          route={assigned}
          estimate={
            tripRoad.assigned || l.status === 'cancelled'
              ? null
              : {
                  client: carrier.client,
                  loadId: l.id,
                  unitType: l.unit_type,
                  weightKg: l.weight_kg,
                  hazmat: l.special_requirements.includes('hazmat_permit'),
                }
          }
        />
        <Group>
          <DetailRow
            label={copy.pickupWindow}
            value={copy.window(
              formatDateTime(l.pickup_window_start),
              formatDateTime(l.pickup_window_end),
            )}
          />
          <DetailRow
            label={copy.deliveryWindow}
            value={copy.window(
              formatDateTime(l.delivery_window_start),
              formatDateTime(l.delivery_window_end),
            )}
          />
          <DetailRow
            label={copy.cargo}
            value={`${cargoTypeLabels[l.cargo_type]} · ${l.description}`}
          />
          {loadUnitFacts(l).map(([label, value]) => (
            <DetailRow key={label} label={label} value={value} />
          ))}
          {l.special_requirements.length > 0 ? (
            <DetailRow
              label={copy.requirements}
              value={l.special_requirements.map((r) => specialRequirementLabels[r]).join(', ')}
            />
          ) : null}
          {l.notes ? <DetailRow label={copy.notes} value={l.notes} /> : null}
        </Group>
        <ShareWithTeamButton client={carrier.client} loadId={l.id} route={route} />

        <SuggestedRoute
          road={road}
          estimateFor={roadsCopy.estimateForLoad(unitTypeLabels[l.unit_type], roadAxles)}
          pickupDwell={pickupDwell}
        />

        <SectionHeader title={carrierLoadsCopy.chat.title} />
        {negotiation.conversationId ? (
          <ChatPanel client={carrier.client} conversationId={negotiation.conversationId} />
        ) : (
          <Group>
            <TextCell tone="dim">
              {l.brokered ? brokeredCopy.carrierChatClosed : carrierLoadsCopy.chat.unavailable}
            </TextCell>
          </Group>
        )}
      </Screen>
      {bar ? <KeyboardBottomBar {...bar} onHeight={setBarHeight} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  head: { gap: spacing.xs },
  noticeAction: { alignItems: 'flex-start' },
  price: { gap: spacing.sm, alignItems: 'flex-start' },
});
