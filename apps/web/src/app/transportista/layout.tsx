import {
  canSeeCollections,
  carrierWebCopy,
  freightCopy,
  managerCompanyCopy,
  navCopy,
  notificationsInboxCopy,
  ratingsCopy,
  shellCopy,
} from '@transport/shared';
import {
  Bell,
  Building2,
  Handshake,
  House,
  Package,
  Route,
  Star,
  Truck,
  Wallet,
} from 'lucide-react';

import { AppShell, type ShellNavGroup } from '@/components/app-shell';
import { NotificationBadge } from '@/components/notifications/notification-badge';
import { carrierContext } from '@/lib/carrier/context';
import { unreadNotificationCount } from '@/lib/notifications/queries';
import { paths } from '@/lib/routing';

/**
 * Carrier area (G10a, D06-E1): the Gerente and the Coordinador of an approved
 * carrier. Loads and negotiations (G10a), trips and the fleet (G10b) and,
 * for the Gerente, "Mi empresa" (G4) and Cobranza (D53). No business unit
 * picker (T2, D19-E2): every screen lists everything the viewer operates and
 * only Flota filters by business unit. No subscription (D24-E2).
 */
export default async function CarrierLayout({ children }: { children: React.ReactNode }) {
  const { viewer, isManager } = await carrierContext(paths.carrier);
  const unread = await unreadNotificationCount(viewer.userId);
  const groups: ShellNavGroup[] = [
    {
      items: [{ href: paths.carrier, label: carrierWebCopy.nav.home, icon: <House aria-hidden /> }],
    },
    {
      label: navCopy.groups.operation,
      items: [
        {
          href: paths.carrierLoads,
          label: carrierWebCopy.nav.loads,
          icon: <Package aria-hidden />,
        },
        {
          href: paths.carrierNegotiations,
          label: carrierWebCopy.nav.negotiations,
          icon: <Handshake aria-hidden />,
        },
        { href: paths.carrierTrips, label: carrierWebCopy.nav.trips, icon: <Route aria-hidden /> },
      ],
    },
    {
      label: navCopy.groups.company,
      items: [
        {
          href: paths.carrierUnits,
          match: paths.carrierFleet,
          label: carrierWebCopy.nav.fleet,
          icon: <Truck aria-hidden />,
        },
        { href: paths.carrierRatings, label: ratingsCopy.nav, icon: <Star aria-hidden /> },
        // D53: Cobranza is the Gerente's (closed in Postgres too).
        ...(canSeeCollections(viewer.role)
          ? [
              {
                href: paths.carrierCollections,
                label: freightCopy.collections.title,
                icon: <Wallet aria-hidden />,
              },
            ]
          : []),
        ...(isManager
          ? [
              {
                href: paths.carrierCompany,
                label: managerCompanyCopy.title,
                icon: <Building2 aria-hidden />,
              },
            ]
          : []),
      ],
    },
    {
      items: [
        {
          href: paths.carrierNotifications,
          label: notificationsInboxCopy.nav,
          icon: <Bell aria-hidden />,
          badge: <NotificationBadge key={unread} userId={viewer.userId} initialCount={unread} />,
        },
      ],
    },
  ];
  return (
    <AppShell
      area={isManager ? shellCopy.managerArea : shellCopy.coordinatorArea}
      groups={groups}
      viewer={viewer}
    >
      {children}
    </AppShell>
  );
}
