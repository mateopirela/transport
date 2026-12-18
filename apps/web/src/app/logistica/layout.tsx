import { brokeredCopy, logisticsCopy, notificationsInboxCopy } from '@transport/shared';
import { Bell, BookUser, Home, Package, Truck, Users, Wallet } from 'lucide-react';
import type { ReactNode } from 'react';

import { AppShell, type ShellNavGroup } from '@/components/app-shell';
import { NotificationBadge } from '@/components/notifications/notification-badge';
import { getLogisticsAccess } from '@/lib/logistics/context';
import { getLogisticsNavTabs, type LogisticsTabKey } from '@/lib/nav';
import { unreadNotificationCount } from '@/lib/notifications/queries';
import { paths } from '@/lib/routing';
import { requireAccess } from '@/lib/session';

const c = brokeredCopy.logistics;

const TAB_ICONS: Record<Exclude<LogisticsTabKey, 'notifications'>, ReactNode> = {
  home: <Home aria-hidden />,
  loads: <Package aria-hidden />,
  trips: <Truck aria-hidden />,
  directory: <BookUser aria-hidden />,
  finance: <Wallet aria-hidden />,
  team: <Users aria-hidden />,
};

/**
 * Logística (W2, D39-E1): only its own accounts, with the second factor (also checked by the proxy).
 * The seven tabs are filtered by the effective permissions of the user; deactivated staff are blocked
 * here as well as in the database (RLS rejects them immediately).
 */
export default async function LogisticsLayout({ children }: { children: ReactNode }) {
  const viewer = await requireAccess(paths.logistics);
  const access = await getLogisticsAccess(viewer.userId);

  if (!access.active) {
    return (
      <main className="mx-auto max-w-md p-8 text-center" role="alert">
        <h1 className="text-xl font-semibold">{logisticsCopy.security.inactiveTitle}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{logisticsCopy.security.inactiveBody}</p>
      </main>
    );
  }

  const unread = await unreadNotificationCount(viewer.userId);
  const tabs = getLogisticsNavTabs(access);
  const groups: ShellNavGroup[] = [
    {
      items: tabs.map((tab) =>
        tab.key === 'notifications'
          ? {
              href: tab.href,
              label: notificationsInboxCopy.nav,
              icon: <Bell aria-hidden />,
              badge: (
                <NotificationBadge key={unread} userId={viewer.userId} initialCount={unread} />
              ),
            }
          : {
              href: tab.href,
              label: logisticsCopy.nav[tab.key],
              icon: TAB_ICONS[tab.key],
            },
      ),
    },
  ];
  return (
    <AppShell area={c.area} groups={groups} viewer={viewer}>
      {children}
    </AppShell>
  );
}
