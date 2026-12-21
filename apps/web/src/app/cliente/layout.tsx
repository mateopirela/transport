import {
  can,
  clientTeamCopy,
  clientTripsCopy,
  freightCopy,
  loadsCopy,
  notificationsInboxCopy,
  shellCopy,
  shipperCompanyCopy,
} from '@transport/shared';
import { Bell, Building2, House, Package, Plus, Truck, Users, Wallet } from 'lucide-react';

import { AppShell, type ShellNavGroup, type ShellNavItem } from '@/components/app-shell';
import { NotificationBadge } from '@/components/notifications/notification-badge';
import { requireActiveClientMember } from '@/lib/client/access';
import { unreadNotificationCount } from '@/lib/notifications/queries';
import { paths } from '@/lib/routing';
import { requireAccess } from '@/lib/session';

/** "Nueva carga": the action of the area, above the sections (§1.5). */
const PUBLISH: ShellNavItem = {
  href: paths.newLoad,
  label: loadsCopy.nav.newLoad,
  icon: <Plus aria-hidden />,
};

/** Shipper area: only shippers whose company is approved. */
export default async function ShipperLayout({ children }: { children: React.ReactNode }) {
  const viewer = await requireAccess(paths.shipper);
  // Deactivated employees are redirected out here; active members carry their permissions.
  const member = await requireActiveClientMember(viewer);
  const unread = await unreadNotificationCount(viewer.userId);

  const canPublish = can(member, 'publish_loads');
  const canSeeLoads = canPublish || can(member, 'accept_quotes');

  // Each entry is shown only when the member holds the permission that gates its page.
  const items: Array<ShellNavItem | null> = [
    { href: paths.shipper, label: loadsCopy.nav.home, icon: <House aria-hidden /> },
    canSeeLoads
      ? { href: paths.shipperLoads, label: loadsCopy.nav.loads, icon: <Package aria-hidden /> }
      : null,
    can(member, 'review_trips')
      ? { href: paths.shipperTrips, label: clientTripsCopy.nav, icon: <Truck aria-hidden /> }
      : null,
    can(member, 'view_payments')
      ? {
          href: paths.shipperPortfolio,
          label: freightCopy.portfolio.title,
          icon: <Wallet aria-hidden />,
        }
      : null,
    can(member, 'manage_team')
      ? {
          href: `${paths.shipper}/equipo`,
          label: clientTeamCopy.nav,
          icon: <Users aria-hidden />,
        }
      : null,
    {
      href: paths.shipperCompany,
      label: shipperCompanyCopy.nav,
      icon: <Building2 aria-hidden />,
    },
    {
      href: paths.shipperNotifications,
      label: notificationsInboxCopy.nav,
      icon: <Bell aria-hidden />,
      badge: <NotificationBadge key={unread} userId={viewer.userId} initialCount={unread} />,
    },
  ];
  const groups: ShellNavGroup[] = [
    { items: items.filter((item): item is ShellNavItem => item !== null) },
  ];
  return (
    <AppShell
      area={shellCopy.shipperArea}
      groups={groups}
      cta={canPublish ? PUBLISH : undefined}
      viewer={viewer}
    >
      {children}
    </AppShell>
  );
}
