import { Redirect, useLocalSearchParams } from 'expo-router';

import { OperatorAssistant } from '../../components/operator-assistant';

export default function OperatorAssistantScreen() {
  const params = useLocalSearchParams<{ tripId?: string | string[] }>();
  const rawTripId = params.tripId;
  const tripId = Array.isArray(rawTripId) ? rawTripId[0] : rawTripId;

  if (!tripId) {
    return <Redirect href="/" />;
  }

  return <OperatorAssistant tripId={tripId} />;
}