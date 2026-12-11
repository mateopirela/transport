import { brokeredCopy, notificationsInboxCopy, waveWWebCopy } from '@transport/shared';
import { Bell, Package, Truck } from 'lucide-react';

import { AppShell, type ShellNavGroup } from '@/components/app-shell';
import { NotificationBadge } from '@/components/notifications/notification-badge';
import { unreadNotificationCount } from '@/lib/notifications/queries';
import { paths } from '@/lib/routing';
import { requireAccess } from '@/lib/session';

const c = brokeredCopy.logistics;

/** Logística (W2, D39-E1): only its own accounts, with the second factor (also checked by the proxy). */
export default async function LogisticsLayout({ children }: { children: React.ReactNode }) {
  const viewer = await requireAccess(paths.logistics);
  const unread = await unreadNotificationCount(viewer.userId);
  const groups: ShellNavGroup[] = [
    {
      items: [
        { href: paths.logistics, label: c.nav, icon: <Package aria-hidden /> },
        {
          href: paths.logisticsTrips,
          label: waveWWebCopy.logistics.nav.trips,
          icon: <Truck aria-hidden />,
        },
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
      {children}
    </AppShell>
  );
}
