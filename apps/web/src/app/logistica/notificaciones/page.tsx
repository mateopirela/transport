import { notificationsInboxCopy } from '@transport/shared';
import type { Metadata } from 'next';

import { NotificationsInbox } from '@/components/notifications/inbox';
import { requireLogisticsPermission } from '@/lib/logistics/context';
import { paths } from '@/lib/routing';
import { requireAccess } from '@/lib/session';

export const metadata: Metadata = { title: notificationsInboxCopy.title };

/** Logística's inbox (W3): new requests, accepted prices and the carriers' offers. */
export default async function LogisticsNotificationsPage({
  searchParams,
}: PageProps<'/logistica/notificaciones'>) {
  const viewer = await requireAccess(paths.logisticsNotifications);
  // Direct URL access is denied unless the member was granted this tab.
  const access = await requireLogisticsPermission('tab:notificaciones');
  const { error } = await searchParams;
  // Finance is owner-only: employees never receive finance-related notifications.
  return (
    <NotificationsInbox
      viewer={viewer}
      area="logistica"
      error={error}
      hideFinance={!access.isOwner}
    />
  );
}
