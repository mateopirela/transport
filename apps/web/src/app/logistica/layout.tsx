import {
  brokeredCopy,
  logisticsCopy,
  notificationsInboxCopy,
  waveWWebCopy,
} from '@transport/shared';
import { Bell, Building2, LayoutDashboard, Package, Truck, Users, Wallet } from 'lucide-react';

import { AppShell, type ShellNavGroup } from '@/components/app-shell';
import { NotificationBadge } from '@/components/notifications/notification-badge';
import { getLogisticsContext } from '@/lib/logistics/context';
import { unreadNotificationCount } from '@/lib/notifications/queries';
import { paths } from '@/lib/routing';
import { requireAccess } from '@/lib/session';

const c = brokeredCopy.logistics;

/** Logística (W2, D39-E1): only its own accounts, with the second factor (also checked by the proxy). */
export default async function LogisticsLayout({ children }: { children: React.ReactNode }) {
  const viewer = await requireAccess(paths.logistics);
  const unread = await unreadNotificationCount(viewer.userId);
  // Active staff row (null when the employee was deactivated or has no row).
  const staff = await getLogisticsContext();
  const isPrimary = staff?.is_primary === true;
  const can = (perm: string): boolean =>
    staff !== null && (isPrimary || staff.permissions?.[perm] === true);

  const items: ShellNavGroup['items'] = [
    {
      href: paths.logistics,
      label: logisticsCopy.nav.home,
      icon: <LayoutDashboard aria-hidden />,
    },
  ];
  if (can('loads')) {
    items.push({
      href: `${paths.logistics}/cargas`,
      label: logisticsCopy.nav.loads,
      icon: <Package aria-hidden />,
    });
  }
  if (can('trips')) {
    items.push({
      href: paths.logisticsTrips,
      label: waveWWebCopy.logistics.nav.trips,
      icon: <Truck aria-hidden />,
    });
  }
  if (can('directory')) {
    items.push({
      href: `${paths.logistics}/directorio`,
      label: logisticsCopy.nav.directory,
      icon: <Building2 aria-hidden />,
    });
  }
  if (can('finance')) {
    items.push({
      href: `${paths.logistics}/finanzas`,
      label: logisticsCopy.nav.finance,
      icon: <Wallet aria-hidden />,
    });
  }
  if (isPrimary) {
    items.push({
      href: `${paths.logistics}/equipo`,
      label: logisticsCopy.nav.team,
      icon: <Users aria-hidden />,
    });
  }

  const groups: ShellNavGroup[] = [
    {
      items: [
        ...items,
        {
          href: paths.logisticsNotifications,
          label: notificationsInboxCopy.nav,
          icon: <Bell aria-hidden />,
          badge: <NotificationBadge key={unread} userId={viewer.userId} initialCount={unread} />,
        },
      ],
    },
  ];
  return (
    <AppShell area={c.area} groups={groups} viewer={viewer}>
      {staff === null ? (
        <div role="alert" className="rounded-md border p-4 text-sm">
          <p className="font-medium">{logisticsCopy.restricted.title}</p>
          <p className="text-muted-foreground">{logisticsCopy.restricted.body}</p>
        </div>
      ) : (
        children
      )}
    </AppShell>
  );
}
