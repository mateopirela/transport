import {
  brokeredCopy,
  canAccess,
  logisticsFinanceCopy,
  notificationsInboxCopy,
  waveWWebCopy,
} from '@transport/shared';
import { Bell, Package, Truck, Users, Wallet } from 'lucide-react';

import { AppShell, type ShellNavGroup } from '@/components/app-shell';
import { NotificationBadge } from '@/components/notifications/notification-badge';
import { getLogisticsAccess } from '@/lib/logistics/context';
import { unreadNotificationCount } from '@/lib/notifications/queries';
import { paths } from '@/lib/routing';
import { requireAccess } from '@/lib/session';

const c = brokeredCopy.logistics;

/** Logística (W2, D39-E1): only its own accounts, with the second factor (also checked by the proxy). */
export default async function LogisticsLayout({ children }: { children: React.ReactNode }) {
  const viewer = await requireAccess(paths.logistics);
  const { permissions, isOwner } = await getLogisticsAccess(viewer.userId);
  const can = (key: Parameters<typeof canAccess>[1]) => canAccess(permissions, key, isOwner);

  const canNotifications = can('tab:notificaciones');
  const unread = canNotifications ? await unreadNotificationCount(viewer.userId) : 0;

  const items: ShellNavGroup['items'] = [];
  if (can('tab:cargas')) {
    items.push({ href: paths.logistics, label: c.nav, icon: <Package aria-hidden /> });
  }
  if (can('tab:viajes')) {
    items.push({
      href: paths.logisticsTrips,
      label: waveWWebCopy.logistics.nav.trips,
      icon: <Truck aria-hidden />,
    });
  }
  if (canNotifications) {
    items.push({
      href: paths.logisticsNotifications,
      label: notificationsInboxCopy.nav,
      icon: <Bell aria-hidden />,
      badge: <NotificationBadge key={unread} userId={viewer.userId} initialCount={unread} />,
    });
  }
  // Finanzas and Equipo are owner-only: canAccess never grants them to employees.
  if (can('tab:finanzas')) {
    items.push({
      href: `${paths.logistics}/finanzas`,
      label: logisticsFinanceCopy.nav.finance,
      icon: <Wallet aria-hidden />,
    });
  }
  if (can('tab:equipo')) {
    items.push({
      href: `${paths.logistics}/equipo`,
      label: logisticsFinanceCopy.nav.team,
      icon: <Users aria-hidden />,
    });
  }
  const groups: ShellNavGroup[] = [{ items }];
  return (
    <AppShell area={c.area} groups={groups} viewer={viewer}>
      {children}
    </AppShell>
  );
}
