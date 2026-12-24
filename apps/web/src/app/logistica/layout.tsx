import { logisticsCopy, notificationsInboxCopy, type LogisticsTab } from '@transport/shared';
import type { Metadata } from 'next';
import { Bell, Building2, LayoutDashboard, Package, Truck, Users, Wallet } from 'lucide-react';

import { AppShell, type ShellNavGroup } from '@/components/app-shell';
import { AssistantPanel } from '@/components/logistics/assistant-panel';
import { NotificationBadge } from '@/components/notifications/notification-badge';
import { Empty } from '@/components/ui/empty';
import { getLogisticsAccess } from '@/lib/logistics/access';
import { LOGISTICS_TAB_PATHS } from '@/lib/logistics/tabs';
import { unreadNotificationCount } from '@/lib/notifications/queries';
import { paths } from '@/lib/routing';
import { requireAccess } from '@/lib/session';

/** On an iPhone the notices (M4) need the page on the home screen, as an app. */
export const metadata: Metadata = { manifest: '/logistica.webmanifest' };

const icons: Record<LogisticsTab, React.ReactNode> = {
  home: <LayoutDashboard aria-hidden />,
  loads: <Package aria-hidden />,
  trips: <Truck aria-hidden />,
  directory: <Building2 aria-hidden />,
  finance: <Wallet aria-hidden />,
  team: <Users aria-hidden />,
  notifications: <Bell aria-hidden />,
};

const labels: Record<LogisticsTab, string> = {
  ...logisticsCopy.tabs,
  notifications: notificationsInboxCopy.nav,
};

/**
 * Logística (W2, D39-E1, L2): the seven tabs and no other. Only its own
 * accounts get in, with the second factor (also checked by the proxy). The
 * bar draws the tabs the account may open (the principal all seven, an
 * employee the ones they hold a key of); each screen checks its own tab on the
 * server, and the data stays Postgres' (L1).
 */
export default async function LogisticsLayout({ children }: { children: React.ReactNode }) {
  const viewer = await requireAccess(paths.logistics);
  const [access, unread] = await Promise.all([
    getLogisticsAccess(viewer),
    unreadNotificationCount(viewer.userId),
  ]);
  const groups: ShellNavGroup[] = [
    {
      items: access.tabs.map(({ tab, soon }) => ({
        href: LOGISTICS_TAB_PATHS[tab],
        label: labels[tab],
        icon: icons[tab],
        badge: soon ? (
          <span className="text-footnote text-text-dim">{logisticsCopy.nav.soonBadge}</span>
        ) : tab === 'notifications' ? (
          <NotificationBadge key={unread} userId={viewer.userId} initialCount={unread} />
        ) : undefined,
      })),
    },
  ];
  const copy = logisticsCopy.noAccess;
  return (
    <AppShell area={logisticsCopy.nav.area} groups={groups} viewer={viewer}>
      {access.tabs.length === 0 ? (
        <Empty
          title={access.active ? copy.title : copy.inactiveTitle}
          description={access.active ? copy.description : copy.inactiveDescription}
        />
      ) : (
        <>
          {children}
          <AssistantPanel />
        </>
      )}
    </AppShell>
  );
}
