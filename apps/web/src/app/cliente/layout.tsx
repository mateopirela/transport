import {
  clientCan,
  clientTeamCopy,
  clientTripsCopy,
  emailChangeCopy,
  freightCopy,
  loadsCopy,
  notificationsInboxCopy,
  shellCopy,
  shipperCompanyCopy,
  type ClientPermission,
} from '@transport/shared';
import { Bell, Building2, House, Package, Plus, Truck, Users, Wallet } from 'lucide-react';

import { AppShell, type ShellNavGroup, type ShellNavItem } from '@/components/app-shell';
import { NotificationBadge } from '@/components/notifications/notification-badge';
import { mayChangeEmailHere } from '@/lib/auth/email-change-access';
import { unreadNotificationCount } from '@/lib/notifications/queries';
import { paths } from '@/lib/routing';
import { requireAccess } from '@/lib/session';

/** "Nueva carga": the action of the area, above the sections (§1.5). */
const PUBLISH: ShellNavItem = {
  href: paths.newLoad,
  label: loadsCopy.nav.newLoad,
  icon: <Plus aria-hidden />,
};

/** Shipper area: only shippers whose company is approved, with the sections each one may open (N8). */
export default async function ShipperLayout({ children }: { children: React.ReactNode }) {
  const viewer = await requireAccess(paths.shipper);
  const unread = await unreadNotificationCount(viewer.userId);
  const can = (perm: ClientPermission) => clientCan(viewer.client, perm);
  const groups: ShellNavGroup[] = [
    {
      items: [
        { href: paths.shipper, label: loadsCopy.nav.home, icon: <House aria-hidden /> },
        ...(can('loads.view')
          ? [
              {
                href: paths.shipperLoads,
                label: loadsCopy.nav.loads,
                icon: <Package aria-hidden />,
              },
            ]
          : []),
        ...(can('trips.view')
          ? [{ href: paths.shipperTrips, label: clientTripsCopy.nav, icon: <Truck aria-hidden /> }]
          : []),
        ...(can('payments.view')
          ? [
              {
                href: paths.shipperPortfolio,
                label: freightCopy.portfolio.title,
                icon: <Wallet aria-hidden />,
              },
            ]
          : []),
        ...(can('company.manage')
          ? [
              {
                href: paths.shipperCompany,
                label: shipperCompanyCopy.nav,
                icon: <Building2 aria-hidden />,
              },
            ]
          : []),
        ...(can('team.manage')
          ? [{ href: paths.shipperTeam, label: clientTeamCopy.nav, icon: <Users aria-hidden /> }]
          : []),
        {
          href: paths.shipperNotifications,
          label: notificationsInboxCopy.nav,
          icon: <Bell aria-hidden />,
          badge: <NotificationBadge key={unread} userId={viewer.userId} initialCount={unread} />,
        },
      ],
    },
  ];
  return (
    <AppShell
      area={shellCopy.shipperArea}
      groups={groups}
      cta={can('loads.send') ? PUBLISH : undefined}
      account={
        mayChangeEmailHere(viewer)
          ? { href: paths.shipperAccount, label: emailChangeCopy.nav }
          : undefined
      }
      viewer={viewer}
    >
      {children}
    </AppShell>
  );
}
