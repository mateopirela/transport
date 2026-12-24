import { mobileNavCopy as nav } from '@transport/shared';
import { Tabs } from 'expo-router/js-tabs';

import type { IconName } from '../../components/icons';
import { TabBar } from '../../components/tab-bar';
import { TabScreens } from '../../components/ui';
import { useTabsScreenOptions } from '../../theme';

const ICONS: Record<string, IconName> = { trip: 'navigate', account: 'more' };

/** Operator view: the assigned trip (B21–B23), its chat with the coordinator (H1) and the account. */
export default function OperatorTabs() {
  const screenOptions = useTabsScreenOptions();
  return (
    <TabScreens>
      <Tabs screenOptions={screenOptions} tabBar={(props) => <TabBar {...props} icons={ICONS} />}>
        <Tabs.Screen name="trip" options={{ title: nav.assignedTrip }} />
        <Tabs.Screen name="account" options={{ title: nav.more }} />
        {/* Opened from the trip and the account (B22); not a tab. */}
        <Tabs.Screen name="location-consent" options={{ href: null }} />
        {/* "Reportar al coordinador" (H1): from the trip or a notification; not a tab. */}
        <Tabs.Screen name="chat/[tripId]" options={{ href: null }} />
        {/* "Mis documentos" (R3): steps 4 and 5 of the operator; from the account and the invitation. */}
        <Tabs.Screen name="documents" options={{ href: null }} />
        {/* "Mis evaluaciones" (N7): from the account. */}
        <Tabs.Screen name="my-ratings" options={{ href: null }} />
        {/* Operator assistant (in-transit mode): opened from the in-transit bar on the trip; not a tab. */}
        <Tabs.Screen name="assistant" options={{ href: null }} />
      </Tabs>
    </TabScreens>
  );
}
